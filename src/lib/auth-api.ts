// Sign-in server functions ('use server'). See src/server/auth.ts.
import { GET } from '@solidjs/web/server-functions'
import * as v from 'valibot'

import {
  authorizeUrl,
  callbackUrl,
  clearedSessionCookie,
  consumeOAuthState,
  createOAuthState,
  createSession,
  deleteSession,
  discoverProvider,
  getSignInMode,
  safeReturnTo,
  sessionCookie,
  SignInError,
  verifyOidcSignIn,
} from '../server/auth'
import { getDatabase } from '../server/db/client'
import { requestEvent } from '../server/session'

export type Me = { signedIn: true; displayName: string } | { signedIn: false; displayName: null }

export type SignInResult = { ok: true; returnTo: string } | { ok: false; message: string }

const shortText = v.pipe(v.string(), v.maxLength(2000))

/** Who is signed in on this browser. Answers signed-out rather than failing. */
export const getMe = GET(async (): Promise<Me> => {
  'use server'
  const session = requestEvent().locals.session
  return session
    ? { signedIn: true, displayName: session.displayName }
    : { signedIn: false, displayName: null }
})

function startSession(displayName: string) {
  const event = requestEvent()
  const { token, expiresAt } = createSession(getDatabase(), displayName)
  event.response.headers.append('Set-Cookie', sessionCookie(token, expiresAt))
}

/**
 * Where the Sign in button sends the browser: the provider's authorize page
 * (Pocket ID), which comes back to /auth/callback. Without a provider
 * (`vp dev`), signs in at once and returns `returnTo` itself.
 */
export async function startSignIn(returnTo: string): Promise<string> {
  'use server'
  const path = safeReturnTo(v.is(shortText, returnTo) ? returnTo : null)
  const mode = getSignInMode()

  if (mode.kind === 'dev') {
    startSession('Local')
    return path
  }

  const metadata = await discoverProvider(mode.oidc.issuer)
  const redirectUri = callbackUrl(requestEvent().request)
  return authorizeUrl(metadata, mode.oidc, createOAuthState(getDatabase(), path), redirectUri)
}

/** Finishes a sign-in from the callback page's `code`, `state` and `iss`. */
export async function completeSignIn(
  code: string,
  state: string,
  iss: string | null,
): Promise<SignInResult> {
  'use server'
  if (!v.is(shortText, code) || !v.is(shortText, state) || !v.is(v.nullable(shortText), iss)) {
    return { ok: false, message: 'The sign-in link is incomplete.' }
  }

  const mode = getSignInMode()
  if (mode.kind !== 'oidc') {
    return { ok: false, message: 'Sign-in is not configured.' }
  }

  const pending = consumeOAuthState(getDatabase(), state)
  if (!pending) {
    return { ok: false, message: 'This sign-in link has expired or was already used.' }
  }

  try {
    const redirectUri = callbackUrl(requestEvent().request)
    const { displayName } = await verifyOidcSignIn(mode.oidc, { code, iss, pending, redirectUri })
    startSession(displayName)
    return { ok: true, returnTo: pending.returnTo }
  } catch (error) {
    if (error instanceof SignInError) return { ok: false, message: error.message }
    throw error
  }
}

export async function signOut(): Promise<void> {
  'use server'
  const event = requestEvent()
  if (event.locals.sessionToken) deleteSession(getDatabase(), event.locals.sessionToken)
  event.locals.session = null
  event.response.headers.append('Set-Cookie', clearedSessionCookie())
}
