import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTVerifyGetKey } from 'jose'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'

import type { AuthenticateMcpOptions, McpAuthMode, McpOAuthConfig } from './mcp-auth'

const authOverride = vi.hoisted(() => ({
  mode: null as McpAuthMode | null,
  keys: undefined as JWTVerifyGetKey | undefined,
}))

vi.mock('./mcp-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mcp-auth')>()
  return {
    ...actual,
    getMcpAuthMode: () => authOverride.mode ?? actual.getMcpAuthMode(),
    authenticateMcpRequest: (request: Request, options?: AuthenticateMcpOptions) =>
      actual.authenticateMcpRequest(request, {
        mode: options?.mode ?? authOverride.mode ?? undefined,
        keys: options?.keys ?? authOverride.keys,
      }),
  }
})

import { DELETE, GET, OPTIONS, POST } from '../routes/api/mcp'
import { MCP_READ_SCOPE, MCP_WRITE_SCOPE } from './mcp-auth'

const ISSUER = 'https://auth.example.test'
const RESOURCE_URI = 'https://todos.example.test/api/mcp'
const LOCAL_DEV_URI = 'http://localhost:5173/api/mcp'
const METADATA_URL = 'https://todos.example.test/.well-known/oauth-protected-resource/api/mcp'

const OAUTH_CONFIG: McpOAuthConfig = {
  issuer: ISSUER,
  resourceUri: RESOURCE_URI,
  resourceMetadataUrl: METADATA_URL,
  allowedSubs: null,
}

let privateKey: CryptoKey
let keySet: JWTVerifyGetKey

beforeAll(async () => {
  const pair = await generateKeyPair('ES256')
  privateKey = pair.privateKey
  const publicJwk = await exportJWK(pair.publicKey)
  publicJwk.kid = 'route-test-key'
  publicJwk.alg = 'ES256'
  keySet = createLocalJWKSet({ keys: [publicJwk] })
})

afterEach(() => {
  authOverride.mode = null
  authOverride.keys = undefined
})

async function signAccessToken(scopes: string[]) {
  return new SignJWT({
    sub: 'user-1',
    client_id: 'mcp-inspector',
    scope: scopes.join(' '),
  })
    .setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: 'route-test-key' })
    .setIssuer(ISSUER)
    .setAudience(RESOURCE_URI)
    .setExpirationTime('10m')
    .sign(privateKey)
}

function expectMcpCorsHeaders(response: Response) {
  expect(response.headers.get('access-control-allow-origin')).toBe('*')
  expect(response.headers.get('access-control-allow-methods')).toBe('POST, OPTIONS')
  expect(response.headers.get('access-control-allow-headers')).toBe(
    'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
  )
  expect(response.headers.get('access-control-expose-headers')).toBe(
    'WWW-Authenticate, Mcp-Session-Id',
  )
  expect(response.headers.get('access-control-allow-credentials')).toBeNull()
}

function expectNoCorsHeaders(response: Response) {
  expect(response.headers.get('access-control-allow-origin')).toBeNull()
  expect(response.headers.get('access-control-allow-methods')).toBeNull()
  expect(response.headers.get('access-control-allow-headers')).toBeNull()
  expect(response.headers.get('access-control-expose-headers')).toBeNull()
  expect(response.headers.get('access-control-allow-credentials')).toBeNull()
}

function mcpPostRequest(
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
  url = RESOURCE_URI,
) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
  })
}

describe('/api/mcp route CORS', () => {
  it('responds to OPTIONS preflight with 204, Allow, and CORS headers in oauth mode', async () => {
    authOverride.mode = { kind: 'oauth', config: OAUTH_CONFIG }

    const response = (await OPTIONS({
      request: new Request(RESOURCE_URI, {
        method: 'OPTIONS',
        headers: {
          origin: 'https://inspector.example.test',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization, content-type, mcp-protocol-version',
        },
      }),
    })) as Response

    expect(response.status).toBe(204)
    expect(response.headers.get('allow')).toBe('POST, OPTIONS')
    expectMcpCorsHeaders(response)
  })

  it('includes CORS headers on 405 Method Not Allowed responses for GET and DELETE in oauth mode', async () => {
    authOverride.mode = { kind: 'oauth', config: OAUTH_CONFIG }

    const getResponse = (await GET({
      request: new Request(RESOURCE_URI, {
        method: 'GET',
        headers: { origin: 'https://inspector.example.test' },
      }),
    })) as Response
    expect(getResponse.status).toBe(405)
    expect(getResponse.headers.get('allow')).toBe('POST, OPTIONS')
    expectMcpCorsHeaders(getResponse)

    const deleteResponse = (await DELETE({
      request: new Request(RESOURCE_URI, {
        method: 'DELETE',
        headers: { origin: 'https://inspector.example.test' },
      }),
    })) as Response
    expect(deleteResponse.status).toBe(405)
    expect(deleteResponse.headers.get('allow')).toBe('POST, OPTIONS')
    expectMcpCorsHeaders(deleteResponse)
  })

  it('includes CORS headers on authenticated POST MCP responses in oauth mode', async () => {
    authOverride.mode = { kind: 'oauth', config: OAUTH_CONFIG }
    authOverride.keys = keySet
    const token = await signAccessToken([MCP_READ_SCOPE, MCP_WRITE_SCOPE])

    const response = (await POST({
      request: mcpPostRequest(
        { method: 'tools/list' },
        { origin: 'https://inspector.example.test', authorization: `Bearer ${token}` },
      ),
    })) as Response

    expect(response.status).toBe(200)
    expectMcpCorsHeaders(response)
    const raw = await response.text()
    expect(raw).toContain('list_todos')
  })

  it('includes CORS and Access-Control-Expose-Headers: WWW-Authenticate on 401 auth challenges', async () => {
    authOverride.mode = { kind: 'oauth', config: OAUTH_CONFIG }
    authOverride.keys = keySet

    const response = (await POST({
      request: mcpPostRequest(
        { method: 'tools/list' },
        { origin: 'https://inspector.example.test', cookie: 'session=ignored' },
      ),
    })) as Response

    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain(
      `resource_metadata="${METADATA_URL}"`,
    )
    expectMcpCorsHeaders(response)
  })

  it('includes CORS and Access-Control-Expose-Headers: WWW-Authenticate on 403 insufficient_scope challenges', async () => {
    authOverride.mode = { kind: 'oauth', config: OAUTH_CONFIG }
    authOverride.keys = keySet
    const readOnlyToken = await signAccessToken([MCP_READ_SCOPE])

    const response = (await POST({
      request: mcpPostRequest(
        {
          method: 'tools/call',
          params: { name: 'create_todo', arguments: { label: 'Blocked by scope' } },
        },
        { origin: 'https://inspector.example.test', authorization: `Bearer ${readOnlyToken}` },
      ),
    })) as Response

    expect(response.status).toBe(403)
    const challenge = response.headers.get('www-authenticate') ?? ''
    expect(challenge).toContain('error="insufficient_scope"')
    expect(challenge).toContain(`resource_metadata="${METADATA_URL}"`)
    expectMcpCorsHeaders(response)
  })

  it('includes CORS headers on 503 disabled responses', async () => {
    authOverride.mode = { kind: 'disabled', reason: 'MCP is not configured' }

    const response = (await POST({
      request: mcpPostRequest(
        { method: 'tools/list' },
        { origin: 'https://inspector.example.test' },
      ),
    })) as Response

    expect(response.status).toBe(503)
    expectMcpCorsHeaders(response)
  })

  it('rejects foreign origins and omits wildcard CORS on OPTIONS, POST, GET, and DELETE in dev mode', async () => {
    authOverride.mode = { kind: 'dev' }

    const preflight = (await OPTIONS({
      request: new Request(LOCAL_DEV_URI, {
        method: 'OPTIONS',
        headers: {
          origin: 'https://evil.example',
          'access-control-request-method': 'POST',
        },
      }),
    })) as Response
    expect(preflight.status).toBe(403)
    expectNoCorsHeaders(preflight)

    const foreignPost = (await POST({
      request: mcpPostRequest(
        { method: 'tools/list' },
        { origin: 'https://evil.example' },
        LOCAL_DEV_URI,
      ),
    })) as Response
    expect(foreignPost.status).toBe(403)
    expectNoCorsHeaders(foreignPost)

    const nullOriginPost = (await POST({
      request: mcpPostRequest({ method: 'tools/list' }, { origin: 'null' }, LOCAL_DEV_URI),
    })) as Response
    expect(nullOriginPost.status).toBe(403)
    expectNoCorsHeaders(nullOriginPost)

    const foreignGet = (await GET({
      request: new Request(LOCAL_DEV_URI, {
        method: 'GET',
        headers: { origin: 'https://evil.example' },
      }),
    })) as Response
    expect(foreignGet.status).toBe(403)
    expectNoCorsHeaders(foreignGet)

    const foreignDelete = (await DELETE({
      request: new Request(LOCAL_DEV_URI, {
        method: 'DELETE',
        headers: { origin: 'https://evil.example' },
      }),
    })) as Response
    expect(foreignDelete.status).toBe(403)
    expectNoCorsHeaders(foreignDelete)
  })

  it('allows non-browser and same-origin requests in dev mode without emitting wildcard CORS headers', async () => {
    authOverride.mode = { kind: 'dev' }

    const cliPost = (await POST({
      request: mcpPostRequest({ method: 'tools/list' }, {}, LOCAL_DEV_URI),
    })) as Response
    expect(cliPost.status).toBe(200)
    expectNoCorsHeaders(cliPost)
    expect(await cliPost.text()).toContain('list_todos')

    const sameOriginPost = (await POST({
      request: mcpPostRequest(
        { method: 'tools/list' },
        { origin: 'http://localhost:5173' },
        LOCAL_DEV_URI,
      ),
    })) as Response
    expect(sameOriginPost.status).toBe(200)
    expectNoCorsHeaders(sameOriginPost)

    const localOptions = (await OPTIONS({
      request: new Request(LOCAL_DEV_URI, {
        method: 'OPTIONS',
        headers: { origin: 'http://localhost:5173' },
      }),
    })) as Response
    expect(localOptions.status).toBe(204)
    expect(localOptions.headers.get('allow')).toBe('POST, OPTIONS')
    expectNoCorsHeaders(localOptions)

    const localGet = (await GET({
      request: new Request(LOCAL_DEV_URI, { method: 'GET' }),
    })) as Response
    expect(localGet.status).toBe(405)
    expect(localGet.headers.get('allow')).toBe('POST, OPTIONS')
    expectNoCorsHeaders(localGet)
  })
})
