import { createHash } from 'node:crypto'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  authorizeUrl,
  callbackUrl,
  codeChallenge,
  consumeOAuthState,
  createOAuthState,
  createSession,
  deleteSession,
  discoverProvider,
  findSession,
  getSignInMode,
  safeReturnTo,
  sessionCookie,
  SESSION_TTL_MS,
  verifyOidcSignIn,
  type ProviderMetadata,
} from './auth'
import { openDatabase, type Database } from './db/client'
import { oauthStates, sessions } from './db/schema'

const DAY = 24 * 60 * 60 * 1000
const urlOf = (input: RequestInfo | URL) =>
  input instanceof Request ? input.url : input.toString()
const now = 1_795_000_000_000
const issuer = 'https://auth.example.test'
const oidc = { issuer, clientId: 'todos', clientSecret: 'secret', allowedSub: 'user-1' }
const metadata: ProviderMetadata = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/api/oidc/token`,
  jwks_uri: `${issuer}/.well-known/jwks.json`,
  authorization_response_iss_parameter_supported: true,
}

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

describe('sign-in mode', () => {
  const configured = {
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: 'todos',
    OIDC_CLIENT_SECRET: 'secret',
    ALLOWED_OIDC_SUB: 'user-1',
  }

  it('uses the provider when it is configured', () => {
    expect(getSignInMode(configured, true)).toEqual({ kind: 'oidc', oidc })
  })

  it('signs in at once locally, and in production only when asked to', () => {
    expect(getSignInMode({}, false)).toEqual({ kind: 'dev' })
    expect(getSignInMode({ DEV_SIGN_IN: true }, true)).toEqual({ kind: 'dev' })
    expect(() => getSignInMode({}, true)).toThrow(/Sign-in is not configured/)
    expect(() => getSignInMode({ DEV_SIGN_IN: false }, true)).toThrow(/not configured/)
  })

  it('refuses a half-configured provider', () => {
    expect(() => getSignInMode({ OIDC_ISSUER: issuer }, false)).toThrow(/or none/)
  })
})

describe('sessions', () => {
  it('finds a session by its token and stores only a hash', () => {
    const { token } = createSession(db, 'octocat', now)

    expect(findSession(db, token, now + 1000)).toEqual({
      displayName: 'octocat',
      expiresAt: now + SESSION_TTL_MS,
      renewed: false,
    })
    expect(findSession(db, 'not-the-token', now)).toBeNull()
    expect(JSON.stringify(db.select().from(sessions).all())).not.toContain(token)
  })

  it('extends a session used again after a day', () => {
    const { token } = createSession(db, 'octocat', now)

    const later = now + 2 * DAY
    expect(findSession(db, token, later)).toMatchObject({
      expiresAt: later + SESSION_TTL_MS,
      renewed: true,
    })
    expect(findSession(db, token, later + 1000)?.renewed).toBe(false)
  })

  it('ends after 90 days without use, or on sign-out', () => {
    const first = createSession(db, 'octocat', now)
    expect(findSession(db, first.token, now + SESSION_TTL_MS)).toBeNull()

    const second = createSession(db, 'octocat', now)
    deleteSession(db, second.token)
    expect(findSession(db, second.token, now)).toBeNull()
  })

  it('sets an HttpOnly, SameSite=Lax cookie for the remaining lifetime', () => {
    expect(sessionCookie('token', now + SESSION_TTL_MS, now)).toBe(
      `session=token; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; HttpOnly; SameSite=Lax`,
    )
  })
})

describe('return path', () => {
  it.each([
    [
      '/backlog?share_title=A&share_url=https%3A%2F%2Fexample.com',
      '/backlog?share_title=A&share_url=https%3A%2F%2Fexample.com',
    ],
    ['/current#todo', '/current#todo'],
    ['https://evil.example/', '/current'],
    ['//evil.example/', '/current'],
    ['/\\evil.example/', '/current'],
    ['/a/..//evil.example/', '/current'],
    ['/auth/callback?code=1', '/current'],
    ['current', '/current'],
    [undefined, '/current'],
  ])('%s → %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected)
  })
})

describe('OAuth state', () => {
  it('returns the stored path, verifier and nonce once, within 10 minutes', () => {
    const started = createOAuthState(db, '/backlog', now)

    expect(consumeOAuthState(db, started.state, now + 1000)).toEqual({
      returnTo: '/backlog',
      codeVerifier: started.codeVerifier,
      nonce: started.nonce,
    })
    expect(consumeOAuthState(db, started.state, now + 1000)).toBeNull()

    const late = createOAuthState(db, '/backlog', now)
    expect(consumeOAuthState(db, late.state, now + 11 * 60 * 1000)).toBeNull()
  })

  it('stores only a hash of the state', () => {
    const { state } = createOAuthState(db, '/backlog', now)
    expect(JSON.stringify(db.select().from(oauthStates).all())).not.toContain(state)
  })

  it('goes into the authorize URL with PKCE S256 and a nonce', () => {
    const started = createOAuthState(db, '/backlog', now)
    const url = new URL(
      authorizeUrl(
        metadata,
        oidc,
        started,
        'https://14-todos.homelab.einzelmensch.de/auth/callback',
      ),
    )
    expect(url.origin + url.pathname).toBe(`${issuer}/authorize`)
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'todos',
      redirect_uri: 'https://14-todos.homelab.einzelmensch.de/auth/callback',
      scope: 'openid profile',
      state: started.state,
      nonce: started.nonce,
      code_challenge: createHash('sha256').update(started.codeVerifier).digest('base64url'),
      code_challenge_method: 'S256',
    })
  })

  it('computes the RFC 7636 S256 challenge', () => {
    // Appendix B of RFC 7636.
    expect(codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    )
  })

  it('derives the callback URL from forwarded proxy headers or request URL', () => {
    const proxied = new Request('http://14-todos.homelab.einzelmensch.de/_server', {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': '14-todos.homelab.einzelmensch.de',
      },
    })
    expect(callbackUrl(proxied)).toBe('https://14-todos.homelab.einzelmensch.de/auth/callback')

    const local = new Request('http://localhost:5173/_server')
    expect(callbackUrl(local)).toBe('http://localhost:5173/auth/callback')
  })
})

describe('provider discovery', () => {
  it('refuses a document that names another issuer', async () => {
    const other = 'https://other.example.test'
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ ...metadata, issuer }))
    await expect(discoverProvider(other, fetchImpl)).rejects.toThrow(/different issuer/)
  })

  it('fetches the document once per issuer', async () => {
    const cachedIssuer = 'https://cached.example.test'
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      Response.json({ ...metadata, issuer: cachedIssuer }),
    )
    await discoverProvider(cachedIssuer, fetchImpl)
    await discoverProvider(cachedIssuer, fetchImpl)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(urlOf(fetchImpl.mock.calls[0]![0])).toBe(
      `${cachedIssuer}/.well-known/openid-configuration`,
    )
  })

  it('retries after a failed fetch', async () => {
    const flakyIssuer = 'https://flaky.example.test'
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(discoverProvider(flakyIssuer, offline)).rejects.toThrow(/Could not reach/)
    const online = vi.fn<typeof fetch>(async () =>
      Response.json({ ...metadata, issuer: flakyIssuer }),
    )
    await expect(discoverProvider(flakyIssuer, online)).resolves.toMatchObject({
      issuer: flakyIssuer,
    })
  })
})

describe('OIDC verification', () => {
  let privateKey: CryptoKey
  let keys: JWTVerifyGetKey
  const pending = { returnTo: '/backlog', codeVerifier: 'the-verifier', nonce: 'the-nonce' }
  const redirectUri = 'https://todos.example.test/auth/callback'

  beforeAll(async () => {
    const pair = await generateKeyPair('RS256')
    privateKey = pair.privateKey
    keys = createLocalJWKSet({
      keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
    })
  })

  function idToken(claims: Record<string, unknown> = {}, audience = 'todos') {
    return new SignJWT({
      sub: 'user-1',
      nonce: 'the-nonce',
      preferred_username: 'jason',
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey)
  }

  function fakeProvider(token: unknown) {
    return vi.fn<typeof fetch>(async (input) =>
      urlOf(input).endsWith('/openid-configuration')
        ? Response.json(metadata)
        : Response.json(token, { status: (token as { id_token?: unknown })?.id_token ? 200 : 400 }),
    )
  }

  async function verify(
    token: unknown,
    iss: string | null = issuer,
    fetchImpl: typeof fetch = fakeProvider(token),
  ) {
    return verifyOidcSignIn(oidc, { code: 'code', iss, pending, redirectUri }, { fetchImpl, keys })
  }

  it('accepts the allowed account and exchanges the code with PKCE', async () => {
    const fetchImpl = fakeProvider({ id_token: await idToken() })
    await expect(verify(undefined, issuer, fetchImpl)).resolves.toEqual({ displayName: 'jason' })

    const exchange = fetchImpl.mock.calls.find(([input]) => urlOf(input).endsWith('/token'))!
    const init = exchange[1]!
    expect(init.headers).toMatchObject({
      Authorization: `Basic ${Buffer.from('todos:secret').toString('base64')}`,
    })
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({
      grant_type: 'authorization_code',
      code: 'code',
      redirect_uri: redirectUri,
      code_verifier: 'the-verifier',
    })
  })

  it('refuses a callback from another issuer, or without iss (RFC 9207)', async () => {
    const token = { id_token: await idToken() }
    await expect(verify(token, 'https://evil.example.test')).rejects.toThrow(/different provider/)
    await expect(verify(token, null)).rejects.toThrow(/different provider/)
  })

  it('refuses any other account', async () => {
    await expect(verify({ id_token: await idToken({ sub: 'user-2' }) })).rejects.toThrow(
      'This account is not allowed to use this app.',
    )
  })

  it('refuses a wrong nonce, audience or signature', async () => {
    await expect(verify({ id_token: await idToken({ nonce: 'other' }) })).rejects.toThrow(
      /could not be verified/,
    )
    await expect(verify({ id_token: await idToken({}, 'another-client') })).rejects.toThrow(
      /could not be verified/,
    )
    const [header, payload] = (await idToken()).split('.')
    await expect(verify({ id_token: `${header}.${payload}.AAAA` })).rejects.toThrow(
      /could not be verified/,
    )
  })

  it('reports a code the provider refused', async () => {
    await expect(
      verify({ error: 'invalid_grant', error_description: 'The code is wrong.' }),
    ).rejects.toThrow('The sign-in provider did not accept the sign-in: The code is wrong.')
  })

  it('falls back to the name, then the subject, for display', async () => {
    await expect(
      verify({ id_token: await idToken({ preferred_username: undefined, name: 'Jason' }) }),
    ).resolves.toEqual({ displayName: 'Jason' })
    await expect(
      verify({ id_token: await idToken({ preferred_username: undefined }) }),
    ).resolves.toEqual({ displayName: 'user-1' })
  })
})
