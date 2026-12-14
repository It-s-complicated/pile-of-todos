import 'server-only'

import { createHash, randomBytes } from 'node:crypto'
import { serializeCookie } from '@solidjs/web'
import { eq, lt } from 'drizzle-orm'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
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

export type OidcConfig = {
  issuer: string
  clientId: string
  clientSecret: string
  /** The `sub` claim of the one account allowed in. */
  allowedSub: string
}

/**
 * How people sign in: through the OpenID Connect provider (Pocket ID) when
 * it is configured, otherwise at once ("dev"), which only `vp dev` and
 * `DEV_SIGN_IN=true` allow. Throws when neither applies, so a misconfigured
 * production server fails at boot instead of letting anyone in.
 */
export function getSignInMode(
  variables: Partial<typeof env> = env,
  production = import.meta.env.PROD,
): { kind: 'oidc'; oidc: OidcConfig } | { kind: 'dev' } {
  const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, ALLOWED_OIDC_SUB, DEV_SIGN_IN } =
    variables
  const oidc = [OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, ALLOWED_OIDC_SUB]

  if (oidc.every((value) => value !== undefined)) {
    return {
      kind: 'oidc',
      oidc: {
        issuer: OIDC_ISSUER!,
        clientId: OIDC_CLIENT_ID!,
        clientSecret: OIDC_CLIENT_SECRET!,
        allowedSub: ALLOWED_OIDC_SUB!,
      },
    }
  }
  if (oidc.some((value) => value !== undefined)) {
    throw new Error(
      'Set all of OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and ALLOWED_OIDC_SUB, or none.',
    )
  }
  if (production && !DEV_SIGN_IN) {
    throw new Error(
      'Sign-in is not configured: set OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET and ' +
        'ALLOWED_OIDC_SUB. For a local run of the production build, DEV_SIGN_IN=true ' +
        'lets anyone who can reach the server sign in without the provider.',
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

export type OAuthState = {
  /** Goes to the provider and comes back on the callback. */
  state: string
  /** PKCE secret; only its S256 hash goes to the provider. */
  codeVerifier: string
  /** Must come back inside the ID token. */
  nonce: string
}

/** Starts a sign-in: a single-use state with its PKCE verifier and nonce. */
export function createOAuthState(db: Database, returnTo: string, now = Date.now()): OAuthState {
  deleteExpired(db, now)
  const started = { state: randomToken(), codeVerifier: randomToken(), nonce: randomToken() }
  db.insert(oauthStates)
    .values({
      stateHash: sha256(started.state),
      returnTo,
      codeVerifier: started.codeVerifier,
      nonce: started.nonce,
      expiresAt: now + OAUTH_STATE_TTL_MS,
    })
    .run()
  return started
}

export type PendingSignIn = { returnTo: string; codeVerifier: string; nonce: string }

/** What was stored with `state`; a state works once and for 10 minutes. */
export function consumeOAuthState(
  db: Database,
  state: string,
  now = Date.now(),
): PendingSignIn | null {
  const row = db
    .delete(oauthStates)
    .where(eq(oauthStates.stateHash, sha256(state)))
    .returning()
    .get()

  return row && row.expiresAt > now
    ? { returnTo: row.returnTo, codeVerifier: row.codeVerifier, nonce: row.nonce }
    : null
}

// --- OpenID Connect ------------------------------------------------------------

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
 * Each origin must be a callback URL of the client at the provider.
 */
export function callbackUrl(request: Request): string {
  const url = new URL(request.url)
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim()
  const proto =
    forwardedProto === 'http' || forwardedProto === 'https' ? `${forwardedProto}:` : url.protocol
  const host = forwardedHost || request.headers.get('host')?.trim() || url.host
  return `${proto}//${host}/auth/callback`
}

export type ProviderMetadata = {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
  authorization_response_iss_parameter_supported?: boolean
}

/** Bounded network calls; a failure becomes a message for the callback page. */
function providerFetch(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    try {
      return await fetchImpl(input, { ...init, signal: AbortSignal.timeout(10_000) })
    } catch {
      throw new SignInError('Could not reach the sign-in provider. Try again in a moment.')
    }
  }
}

const discovered = new Map<string, Promise<ProviderMetadata>>()

/**
 * The provider's discovery document, fetched once per issuer and kept while
 * the server runs (a failed fetch is retried next time). Its `issuer` must be
 * exactly the configured one (OpenID Connect Discovery, section 4.3).
 */
export function discoverProvider(
  issuer: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderMetadata> {
  const cached = discovered.get(issuer)
  if (cached) return cached

  const loading = (async () => {
    const response = await providerFetch(fetchImpl)(`${issuer}/.well-known/openid-configuration`)
    const metadata = (await response.json().catch(() => null)) as ProviderMetadata | null
    if (!response.ok || !metadata) {
      throw new SignInError('The sign-in provider did not describe itself.')
    }
    if (metadata.issuer !== issuer) {
      throw new SignInError('The sign-in provider names a different issuer.')
    }
    for (const key of ['authorization_endpoint', 'token_endpoint', 'jwks_uri'] as const) {
      if (typeof metadata[key] !== 'string') {
        throw new SignInError('The sign-in provider did not describe itself.')
      }
    }
    return metadata
  })()
  discovered.set(issuer, loading)
  loading.catch(() => discovered.delete(issuer))
  return loading
}

const keySets = new Map<string, JWTVerifyGetKey>()

/** The provider's signing keys, cached and refetched by `jose` on rotation. */
function providerKeys(jwksUri: string): JWTVerifyGetKey {
  let keys = keySets.get(jwksUri)
  if (!keys) {
    keys = createRemoteJWKSet(new URL(jwksUri))
    keySets.set(jwksUri, keys)
  }
  return keys
}

/** RFC 7636 S256 code challenge for a verifier. */
export function codeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url')
}

/**
 * The provider's authorize page: authorization code flow with PKCE (S256), a
 * nonce for the ID token, and only the `openid profile` scopes (the subject
 * and a name to show).
 */
export function authorizeUrl(
  metadata: ProviderMetadata,
  oidc: OidcConfig,
  started: OAuthState,
  redirectUri: string,
): string {
  const url = new URL(metadata.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', oidc.clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', 'openid profile')
  url.searchParams.set('state', started.state)
  url.searchParams.set('nonce', started.nonce)
  url.searchParams.set('code_challenge', codeChallenge(started.codeVerifier))
  url.searchParams.set('code_challenge_method', 'S256')
  return url.toString()
}

export type CallbackParameters = {
  code: string
  /** RFC 9207 `iss` from the callback URL, when the provider sent one. */
  iss: string | null
  pending: PendingSignIn
  redirectUri: string
}

/**
 * Checks the callback came from the configured provider (RFC 9207),
 * exchanges the code with the PKCE verifier (client_secret_basic), verifies
 * the ID token (signature, issuer, audience, expiry, nonce) and checks it is
 * the allowed account. Tokens are used once and not kept.
 */
export async function verifyOidcSignIn(
  oidc: OidcConfig,
  callback: CallbackParameters,
  { fetchImpl = fetch, keys }: { fetchImpl?: typeof fetch; keys?: JWTVerifyGetKey } = {},
): Promise<{ displayName: string }> {
  const metadata = await discoverProvider(oidc.issuer, fetchImpl)

  // RFC 9207: a provider that announces `iss` must send it, and it must match.
  const issMissing =
    callback.iss === null && metadata.authorization_response_iss_parameter_supported === true
  if (issMissing || (callback.iss !== null && callback.iss !== oidc.issuer)) {
    throw new SignInError('The sign-in came back from a different provider.')
  }

  const credentials = `${encodeURIComponent(oidc.clientId)}:${encodeURIComponent(oidc.clientSecret)}`
  const tokenResponse = await providerFetch(fetchImpl)(metadata.token_endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: `Basic ${Buffer.from(credentials).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: callback.code,
      redirect_uri: callback.redirectUri,
      code_verifier: callback.pending.codeVerifier,
    }),
  })
  const token = (await tokenResponse.json().catch(() => null)) as {
    id_token?: string
    error_description?: string
  } | null

  if (!tokenResponse.ok || typeof token?.id_token !== 'string') {
    throw new SignInError(
      `The sign-in provider did not accept the sign-in${token?.error_description ? `: ${token.error_description}` : '.'}`,
    )
  }

  let claims: Record<string, unknown>
  try {
    ;({ payload: claims } = await jwtVerify(
      token.id_token,
      keys ?? providerKeys(metadata.jwks_uri),
      { issuer: oidc.issuer, audience: oidc.clientId, clockTolerance: 5 },
    ))
  } catch {
    throw new SignInError('The sign-in could not be verified.')
  }

  if (claims.nonce !== callback.pending.nonce) {
    throw new SignInError('The sign-in could not be verified.')
  }
  if (claims.sub !== oidc.allowedSub) {
    throw new SignInError('This account is not allowed to use this app.')
  }

  const name = [claims.preferred_username, claims.name].find(
    (value): value is string => typeof value === 'string' && value.trim() !== '',
  )
  return { displayName: name ?? oidc.allowedSub }
}
