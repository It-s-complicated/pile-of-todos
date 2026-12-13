import 'server-only'

import { createHash, randomBytes } from 'node:crypto'
import { serializeCookie } from '@solidjs/web'
import { eq, lt } from 'drizzle-orm'
import { env } from 'virtual:solid-env/server'

import type { Database } from './db/client'
import { oauthStates, sessions } from './db/schema'

export const SESSION_COOKIE = 'session'
const DAY_MS = 24 * 60 * 60 * 1000
export const SESSION_TTL_MS = 90 * DAY_MS
/** A session used again after a day gets a fresh 90 days (and cookie). */
const SESSION_RENEW_AFTER_MS = DAY_MS
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000
const DEFAULT_RETURN_TO = '/current'

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const randomToken = () => randomBytes(32).toString('base64url')

// --- Configuration ---------------------------------------------------------

export type GithubConfig = { clientId: string; clientSecret: string; allowedUserId: number }

/**
 * How people sign in: through GitHub when the OAuth app is configured,
 * otherwise at once ("dev"), which only `vp dev` and `DEV_SIGN_IN=true`
 * allow. Throws when neither applies, so a misconfigured production server
 * fails at boot instead of letting anyone in.
 */
export function getSignInMode(
  variables: Partial<typeof env> = env,
  production = import.meta.env.PROD,
): { kind: 'github'; github: GithubConfig } | { kind: 'dev' } {
  const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_GITHUB_USER_ID, DEV_SIGN_IN } = variables
  const github = [GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET, ALLOWED_GITHUB_USER_ID]

  if (github.every((value) => value !== undefined)) {
    return {
      kind: 'github',
      github: {
        clientId: GITHUB_CLIENT_ID!,
        clientSecret: GITHUB_CLIENT_SECRET!,
        allowedUserId: Number(ALLOWED_GITHUB_USER_ID),
      },
    }
  }
  if (github.some((value) => value !== undefined)) {
    throw new Error(
      'Set all of GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and ALLOWED_GITHUB_USER_ID, or none.',
    )
  }
  if (production && !DEV_SIGN_IN) {
    throw new Error(
      'Sign-in is not configured: set GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and ' +
        'ALLOWED_GITHUB_USER_ID. For a local run of the production build, DEV_SIGN_IN=true ' +
        'lets anyone who can reach the server sign in without GitHub.',
    )
  }
  return { kind: 'dev' }
}

// --- Sessions ----------------------------------------------------------------

export type Session = {
  displayName: string
  expiresAt: number
  /** True when this lookup extended the session, so the cookie needs resending. */
  renewed: boolean
}

function deleteExpired(db: Database, now: number) {
  db.delete(sessions).where(lt(sessions.expiresAt, now)).run()
  db.delete(oauthStates).where(lt(oauthStates.expiresAt, now)).run()
}

/** Starts a session; the returned token goes into the cookie and nowhere else. */
export function createSession(db: Database, displayName: string, now = Date.now()) {
  deleteExpired(db, now)
  const token = randomToken()
  const expiresAt = now + SESSION_TTL_MS
  db.insert(sessions)
    .values({ tokenHash: sha256(token), displayName, createdAt: now, expiresAt })
    .run()
  return { token, expiresAt }
}

/** The session for a cookie token, extended (sliding expiry) when due. */
export function findSession(db: Database, token: string, now = Date.now()): Session | null {
  const tokenHash = sha256(token)
  const row = db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get()

  if (!row || row.expiresAt <= now) {
    return null
  }

  if (now + SESSION_TTL_MS - row.expiresAt < SESSION_RENEW_AFTER_MS) {
    return { displayName: row.displayName, expiresAt: row.expiresAt, renewed: false }
  }

  const expiresAt = now + SESSION_TTL_MS
  db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, tokenHash)).run()
  return { displayName: row.displayName, expiresAt, renewed: true }
}

export function deleteSession(db: Database, token: string) {
  db.delete(sessions)
    .where(eq(sessions.tokenHash, sha256(token)))
    .run()
}

export function sessionCookie(token: string, expiresAt: number, now = Date.now()) {
  return serializeCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    // Not on plain http (a phone on the LAN running `vp dev`); production is HTTPS.
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    maxAge: (expiresAt - now) / 1000,
  })
}

export function clearedSessionCookie() {
  return serializeCookie(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', maxAge: 0 })
}

// --- OAuth state and return path ---------------------------------------------

/**
 * A path in this app to return to after signing in. Anything else (another
 * origin, `//host`, the callback itself) becomes `/current`, so the sign-in
 * flow can't be used to send someone elsewhere.
 */
export function safeReturnTo(path: unknown): string {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
    return DEFAULT_RETURN_TO
  }

  const base = 'http://app.invalid'
  try {
    const url = new URL(path, base)
    // Dot segments can turn `/a/..//host` into the protocol-relative `//host`.
    if (url.origin !== base || url.pathname.startsWith('//') || url.pathname.startsWith('/auth/')) {
      return DEFAULT_RETURN_TO
    }
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return DEFAULT_RETURN_TO
  }
}

export function createOAuthState(db: Database, returnTo: string, now = Date.now()): string {
  deleteExpired(db, now)
  const state = randomToken()
  db.insert(oauthStates)
    .values({ stateHash: sha256(state), returnTo, expiresAt: now + OAUTH_STATE_TTL_MS })
    .run()
  return state
}

/** The return path stored with `state`; a state works once and for 10 minutes. */
export function consumeOAuthState(db: Database, state: string, now = Date.now()): string | null {
  const row = db
    .delete(oauthStates)
    .where(eq(oauthStates.stateHash, sha256(state)))
    .returning()
    .get()

  return row && row.expiresAt > now ? row.returnTo : null
}

// --- GitHub ------------------------------------------------------------------

export class SignInError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignInError'
  }
}

/**
 * Builds the `/auth/callback` URL for the current request's origin, honoring
 * `X-Forwarded-Proto` and `X-Forwarded-Host` behind a reverse proxy so
 * production and PR preview deployments each return to their own origin.
 */
export function githubCallbackUrl(request: Request): string {
  const url = new URL(request.url)
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const proto =
    forwardedProto === 'http' || forwardedProto === 'https' ? `${forwardedProto}:` : url.protocol
  const host = forwardedHost || request.headers.get('host')?.trim() || url.host
  return `${proto}//${host}/auth/callback`
}

/**
 * GitHub's authorize page. No scope: the public profile (ID and login) is all
 * the app reads. Passing `redirectUri` lets preview deployments return to
 * their own origin when the OAuth app has wildcard callback matching enabled.
 */
export function githubAuthorizeUrl(
  github: GithubConfig,
  state: string,
  redirectUri?: string,
): string {
  const url = new URL('https://github.com/login/oauth/authorize')
  url.searchParams.set('client_id', github.clientId)
  url.searchParams.set('state', state)
  url.searchParams.set('allow_signup', 'false')
  if (redirectUri) {
    url.searchParams.set('redirect_uri', redirectUri)
  }
  return url.toString()
}

/**
 * Exchanges the callback's `code` for a token, reads the account, and checks
 * it is the allowed one. The token is used once and not kept.
 */
export async function verifyGithubSignIn(
  github: GithubConfig,
  code: string,
  redirectUri?: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ login: string }> {
  const request: typeof fetch = async (input, init) => {
    try {
      return await fetchImpl(input, { ...init, signal: AbortSignal.timeout(10_000) })
    } catch {
      throw new SignInError('Could not reach GitHub. Try again in a moment.')
    }
  }

  const tokenResponse = await request('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: github.clientId,
      client_secret: github.clientSecret,
      code,
      ...(redirectUri ? { redirect_uri: redirectUri } : {}),
    }),
  })
  const token = (await tokenResponse.json().catch(() => null)) as {
    access_token?: string
    error_description?: string
  } | null

  if (!tokenResponse.ok || !token?.access_token) {
    throw new SignInError(
      `GitHub did not accept the sign-in${token?.error_description ? `: ${token.error_description}` : '.'}`,
    )
  }

  const userResponse = await request('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.access_token}`,
      'User-Agent': 'pile-of-todos',
    },
  })
  const user = (await userResponse.json().catch(() => null)) as {
    id?: number
    login?: string
  } | null

  if (!userResponse.ok || typeof user?.id !== 'number' || typeof user.login !== 'string') {
    throw new SignInError('Could not read the GitHub account.')
  }
  if (user.id !== github.allowedUserId) {
    throw new SignInError(`The GitHub account ${user.login} is not allowed to use this app.`)
  }

  return { login: user.login }
}
