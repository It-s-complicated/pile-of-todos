import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  consumeOAuthState,
  createOAuthState,
  createSession,
  deleteSession,
  findSession,
  getSignInMode,
  githubAuthorizeUrl,
  githubCallbackUrl,
  safeReturnTo,
  sessionCookie,
  SESSION_TTL_MS,
  verifyGithubSignIn,
} from './auth'
import { openDatabase, type Database } from './db/client'
import { sessions } from './db/schema'

const DAY = 24 * 60 * 60 * 1000
const now = 1_795_000_000_000
const github = { clientId: 'client', clientSecret: 'secret', allowedUserId: 42 }

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

describe('sign-in mode', () => {
  const configured = {
    GITHUB_CLIENT_ID: 'client',
    GITHUB_CLIENT_SECRET: 'secret',
    ALLOWED_GITHUB_USER_ID: '42',
  }

  it('uses GitHub when it is configured', () => {
    expect(getSignInMode(configured, true)).toEqual({ kind: 'github', github })
  })

  it('signs in at once locally, and in production only when asked to', () => {
    expect(getSignInMode({}, false)).toEqual({ kind: 'dev' })
    expect(getSignInMode({ DEV_SIGN_IN: true }, true)).toEqual({ kind: 'dev' })
    expect(() => getSignInMode({}, true)).toThrow(/Sign-in is not configured/)
    expect(() => getSignInMode({ DEV_SIGN_IN: false }, true)).toThrow(/not configured/)
  })

  it('refuses a half-configured GitHub app', () => {
    expect(() => getSignInMode({ GITHUB_CLIENT_ID: 'client' }, false)).toThrow(/or none/)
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
  it('returns the stored path once, within 10 minutes', () => {
    const state = createOAuthState(db, '/backlog', now)

    expect(consumeOAuthState(db, state, now + 1000)).toBe('/backlog')
    expect(consumeOAuthState(db, state, now + 1000)).toBeNull()

    const late = createOAuthState(db, '/backlog', now)
    expect(consumeOAuthState(db, late, now + 11 * 60 * 1000)).toBeNull()
  })

  it('goes into the authorize URL with optional redirect_uri', () => {
    const url = new URL(
      githubAuthorizeUrl(
        github,
        'the-state',
        'https://14-todos.homelab.einzelmensch.de/auth/callback',
      ),
    )
    expect(url.origin + url.pathname).toBe('https://github.com/login/oauth/authorize')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client',
      state: 'the-state',
      allow_signup: 'false',
      redirect_uri: 'https://14-todos.homelab.einzelmensch.de/auth/callback',
    })
  })

  it('derives the callback URL from forwarded proxy headers or request URL', () => {
    const proxied = new Request('http://14-todos.homelab.einzelmensch.de/_server', {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': '14-todos.homelab.einzelmensch.de',
      },
    })
    expect(githubCallbackUrl(proxied)).toBe(
      'https://14-todos.homelab.einzelmensch.de/auth/callback',
    )

    const local = new Request('http://localhost:5173/_server')
    expect(githubCallbackUrl(local)).toBe('http://localhost:5173/auth/callback')
  })
})

describe('GitHub verification', () => {
  function fakeGithub(user: unknown, token: unknown = { access_token: 'gho_token' }) {
    return vi.fn<typeof fetch>(async (input) =>
      (input instanceof Request ? input.url : input.toString()).endsWith('/access_token')
        ? Response.json(token)
        : Response.json(user),
    )
  }

  it('accepts the allowed account and forwards redirect_uri', async () => {
    const fetchImpl = fakeGithub({ id: 42, login: 'octocat' })
    const redirectUri = 'https://14-todos.homelab.einzelmensch.de/auth/callback'

    await expect(verifyGithubSignIn(github, 'code', redirectUri, fetchImpl)).resolves.toEqual({
      login: 'octocat',
    })
    const [, exchange] = fetchImpl.mock.calls[0]!
    expect(JSON.parse(exchange?.body as string)).toEqual({
      client_id: 'client',
      client_secret: 'secret',
      code: 'code',
      redirect_uri: redirectUri,
    })
    const [, lookup] = fetchImpl.mock.calls[1]!
    expect(lookup?.headers).toMatchObject({ Authorization: 'Bearer gho_token' })
  })

  it('refuses any other account', async () => {
    await expect(
      verifyGithubSignIn(github, 'code', undefined, fakeGithub({ id: 7, login: 'someone' })),
    ).rejects.toThrow('The GitHub account someone is not allowed to use this app.')
  })

  it('reports GitHub being unreachable', async () => {
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(verifyGithubSignIn(github, 'code', undefined, offline)).rejects.toThrow(
      'Could not reach GitHub. Try again in a moment.',
    )
  })

  it('reports a code GitHub refused', async () => {
    await expect(
      verifyGithubSignIn(
        github,
        'code',
        undefined,
        fakeGithub(null, {
          error: 'bad_verification_code',
          error_description: 'The code is wrong.',
        }),
      ),
    ).rejects.toThrow('GitHub did not accept the sign-in: The code is wrong.')
  })
})
