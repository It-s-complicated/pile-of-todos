// Sign-in server functions ('use server'). See src/server/auth.ts.
import { GET } from '@solidjs/web/server-functions'
import * as v from 'valibot'

import {
  clearedSessionCookie,
  consumeOAuthState,
  createOAuthState,
  createSession,
  deleteSession,
  getSignInMode,
  githubAuthorizeUrl,
  githubCallbackUrl,
  safeReturnTo,
  sessionCookie,
  SignInError,
  verifyGithubSignIn,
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
 * Where the Sign in button sends the browser: GitHub's authorize page, which
 * comes back to /auth/callback. Without a GitHub app (`vp dev`), signs in
 * at once and returns `returnTo` itself.
 */
export async function startGithubSignIn(returnTo: string): Promise<string> {
  'use server'
  const path = safeReturnTo(v.is(shortText, returnTo) ? returnTo : null)
  const mode = getSignInMode()

  if (mode.kind === 'dev') {
    startSession('Local')
    return path
  }

  const redirectUri = githubCallbackUrl(requestEvent().request)
  return githubAuthorizeUrl(mode.github, createOAuthState(getDatabase(), path), redirectUri)
}

/** Finishes a GitHub sign-in from the callback page's `code` and `state`. */
export async function completeGithubSignIn(code: string, state: string): Promise<SignInResult> {
  'use server'
  if (!v.is(shortText, code) || !v.is(shortText, state)) {
    return { ok: false, message: 'The sign-in link is incomplete.' }
  }

  const mode = getSignInMode()
  if (mode.kind !== 'github') {
    return { ok: false, message: 'GitHub sign-in is not configured.' }
  }

  const returnTo = consumeOAuthState(getDatabase(), state)
  if (!returnTo) {
    return { ok: false, message: 'This sign-in link has expired or was already used.' }
  }

  try {
    const redirectUri = githubCallbackUrl(requestEvent().request)
    const { login } = await verifyGithubSignIn(mode.github, code, redirectUri)
    startSession(login)
    return { ok: true, returnTo }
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
