// The server middleware chain (start.middleware in vite.config.ts). It fronts
// server function calls and API routes. Page navigations never reach it in
// production: the Node server answers them with the prerendered shell.
import type { StartMiddleware } from '@solidjs/vite-plugin'
import { parseCookieHeader } from '@solidjs/web'
import { createAPIHandler } from 'filesystem-routing/api'
import routes from 'virtual:file-routes'

import { findSession, getSignInMode, SESSION_COOKIE, sessionCookie } from './server/auth'
import { getDatabase } from './server/db/client'

let signInChecked = false

/**
 * Looks up the session cookie for every request and puts it on
 * `event.locals.session` for server functions and API routes. A session that
 * was extended gets its cookie resent with the new expiry.
 */
const session: StartMiddleware = async (event, next) => {
  // A production server without sign-in configuration answers server
  // functions and API routes (the health check too) with a 500 and logs why,
  // instead of letting anyone in. Not for the page: `vp build` prerenders
  // the shell through this chain, without production secrets.
  const { pathname } = new URL(event.request.url)
  if (!signInChecked && (pathname.startsWith('/api/') || pathname.startsWith('/_server'))) {
    getSignInMode()
    signInChecked = true
  }

  const token = parseCookieHeader(event.request.headers.get('cookie'))[SESSION_COOKIE]
  event.locals.session = token ? findSession(getDatabase(), token) : null
  event.locals.sessionToken = token ?? null

  const response = await next()

  // Read again: signing out in this request clears it.
  if (token && event.locals.session?.renewed) {
    response.headers.append('Set-Cookie', sessionCookie(token, event.locals.session.expiresAt))
  }
  return response
}

export default [session, createAPIHandler(routes)] satisfies StartMiddleware[]
