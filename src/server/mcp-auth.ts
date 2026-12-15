import 'server-only'

import {
  bearerAuthChallengeResponse,
  getOAuthProtectedResourceMetadataUrl,
  OAuthError,
  OAuthErrorCode,
  verifyBearerToken,
  type AuthInfo,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { env } from 'virtual:solid-env/server'

export const MCP_READ_SCOPE = 'todos:read'
export const MCP_WRITE_SCOPE = 'todos:write'
export const MCP_SCOPES = [MCP_READ_SCOPE, MCP_WRITE_SCOPE] as const

export const PROTECTED_RESOURCE_METADATA_PATHS = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/api/mcp',
])

export type McpOAuthConfig = {
  issuer: string
  resourceUri: string
  resourceMetadataUrl: string
  allowedSubs: ReadonlySet<string> | null
}

export type McpAuthMode =
  | { kind: 'oauth'; config: McpOAuthConfig }
  | { kind: 'dev' }
  | { kind: 'disabled'; reason: string }

function parseAllowedSubs(raw: string | undefined): ReadonlySet<string> | null {
  if (!raw) return null
  const subs = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  return subs.length > 0 ? new Set(subs) : null
}

/**
 * Resolves how `/api/mcp` authenticates requests:
 * - `oauth` when both an issuer (`MCP_OAUTH_ISSUER` or `OIDC_ISSUER`) and
 *   `MCP_RESOURCE_URI` are configured.
 * - `dev` locally (or when `DEV_SIGN_IN=true`) if neither `MCP_OAUTH_ISSUER`
 *   nor `MCP_RESOURCE_URI` is set, keeping local development secret-free.
 * - `disabled` (fail-closed `503`) in production when MCP OAuth is not yet
 *   configured, or when only one of `MCP_OAUTH_ISSUER` / `MCP_RESOURCE_URI`
 *   is provided.
 */
export function getMcpAuthMode(
  variables: Partial<typeof env> = env,
  production = import.meta.env.PROD,
): McpAuthMode {
  const issuer = variables.MCP_OAUTH_ISSUER ?? variables.OIDC_ISSUER
  const resourceUri = variables.MCP_RESOURCE_URI
  const devBypass = !production || variables.DEV_SIGN_IN === true

  if (issuer && resourceUri) {
    return {
      kind: 'oauth',
      config: {
        issuer,
        resourceUri,
        resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(resourceUri)),
        allowedSubs: parseAllowedSubs(variables.MCP_OAUTH_ALLOWED_SUBS),
      },
    }
  }

  if (resourceUri && !issuer) {
    return {
      kind: 'disabled',
      reason: 'MCP_OAUTH_ISSUER or OIDC_ISSUER must be set when MCP_RESOURCE_URI is configured.',
    }
  }

  if (variables.MCP_OAUTH_ISSUER && !resourceUri) {
    return {
      kind: 'disabled',
      reason: 'MCP_RESOURCE_URI must be set when MCP_OAUTH_ISSUER is configured.',
    }
  }

  if (devBypass) {
    return { kind: 'dev' }
  }

  return {
    kind: 'disabled',
    reason: 'MCP is not configured: set MCP_RESOURCE_URI (and OIDC_ISSUER or MCP_OAUTH_ISSUER).',
  }
}

const jwksCache = new Map<string, JWTVerifyGetKey>()

function issuerKeySet(issuer: string): JWTVerifyGetKey {
  let keys = jwksCache.get(issuer)
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`))
    jwksCache.set(issuer, keys)
  }
  return keys
}

function extractScopes(payload: Record<string, unknown>): string[] {
  const scopes = new Set<string>()
  if (typeof payload.scope === 'string') {
    for (const token of payload.scope.split(/\s+/)) {
      if (token) scopes.add(token)
    }
  }
  if (Array.isArray(payload.scp)) {
    for (const token of payload.scp) {
      if (typeof token === 'string' && token.trim() !== '') {
        scopes.add(token.trim())
      }
    }
  }
  return [...scopes]
}

function extractClientId(payload: Record<string, unknown>): string | null {
  for (const candidate of [payload.client_id, payload.azp]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') {
      return candidate.trim()
    }
  }
  return null
}

/**
 * Creates an RFC 9068 JWT access-token verifier for Pocket ID / OAuth 2.1
 * issuers. Enforces `typ: "at+jwt"`, `iss`, `aud`, `exp`/`nbf`, non-empty
 * `sub`, non-empty `client_id` (or `azp`), and optional `allowedSubs`.
 */
export function createMcpTokenVerifier(
  config: McpOAuthConfig,
  keys?: JWTVerifyGetKey,
): OAuthTokenVerifier {
  const keySet = keys ?? issuerKeySet(config.issuer)
  const expectedResource = new URL(config.resourceUri)

  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let payload: Record<string, unknown>
      try {
        ;({ payload } = await jwtVerify(token, keySet, {
          issuer: config.issuer,
          audience: config.resourceUri,
          typ: 'at+jwt',
          clockTolerance: 5,
        }))
      } catch {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid or expired access token')
      }

      const sub = typeof payload.sub === 'string' ? payload.sub.trim() : ''
      if (!sub) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Access token is missing a subject')
      }

      const clientId = extractClientId(payload)
      if (!clientId) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Access token is missing a client ID')
      }

      if (config.allowedSubs && !config.allowedSubs.has(sub)) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Subject is not allowed for this MCP API')
      }

      if (typeof payload.exp !== 'number' || Number.isNaN(payload.exp)) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'Access token has no expiration time')
      }

      return {
        token,
        clientId,
        scopes: extractScopes(payload),
        expiresAt: payload.exp,
        resource: expectedResource,
        resourceMetadataUrl: config.resourceMetadataUrl,
        extra: { sub },
      }
    },
  }
}

export type AuthenticateMcpOptions = {
  mode?: McpAuthMode
  keys?: JWTVerifyGetKey
}

export const MCP_ALLOW_HEADER = 'POST, OPTIONS'

export const MCP_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': MCP_ALLOW_HEADER,
  'Access-Control-Allow-Headers':
    'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
} as const

/**
 * Returns `true` when the request carries a foreign `Origin` header (including
 * `Origin: null` or malformed values) or cross-origin Fetch Metadata. Non-browser
 * clients that omit browser origin headers return `false`.
 */
export function isForeignOrigin(request: Request): boolean {
  const originHeader = request.headers.get('origin')
  if (originHeader !== null) {
    try {
      const requestOrigin = new URL(request.url).origin
      const parsedOrigin = new URL(originHeader).origin
      return parsedOrigin === 'null' || parsedOrigin !== requestOrigin
    } catch {
      return true
    }
  }

  const fetchSite = request.headers.get('sec-fetch-site')
  return fetchSite !== null && fetchSite !== 'same-origin' && fetchSite !== 'none'
}

function mcpForeignOriginResponse(): Response {
  return Response.json(
    {
      error: 'forbidden',
      error_description: 'Cross-origin requests are not allowed in local dev mode.',
    },
    { status: 403 },
  )
}

/**
 * Returns a copy of `response` with the `/api/mcp` CORS headers applied.
 * Never sets `Access-Control-Allow-Credentials` because `/api/mcp` is
 * cookie-isolated and authenticates exclusively with Bearer tokens.
 */
export function withMcpCors(response: Response): Response {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(MCP_CORS_HEADERS)) {
    headers.set(name, value)
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * Builds the `OPTIONS /api/mcp` preflight response. In unauthenticated `dev`
 * mode, foreign origins are rejected and wildcard CORS headers are omitted so
 * websites open in the browser cannot access local todos without a token.
 */
export function mcpPreflightResponse(
  request: Request,
  mode: McpAuthMode = getMcpAuthMode(),
): Response {
  if (mode.kind === 'dev') {
    if (isForeignOrigin(request)) {
      return mcpForeignOriginResponse()
    }
    return new Response(null, {
      status: 204,
      headers: { Allow: MCP_ALLOW_HEADER },
    })
  }

  return new Response(null, {
    status: 204,
    headers: { Allow: MCP_ALLOW_HEADER, ...MCP_CORS_HEADERS },
  })
}

/**
 * Builds the `405 Method Not Allowed` response for unsupported `/api/mcp`
 * methods, rejecting foreign origins and omitting wildcard CORS in `dev` mode.
 */
export function mcpMethodNotAllowedResponse(
  request: Request,
  mode: McpAuthMode = getMcpAuthMode(),
): Response {
  if (mode.kind === 'dev') {
    if (isForeignOrigin(request)) {
      return mcpForeignOriginResponse()
    }
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: MCP_ALLOW_HEADER },
    })
  }

  return new Response('Method Not Allowed', {
    status: 405,
    headers: { Allow: MCP_ALLOW_HEADER, ...MCP_CORS_HEADERS },
  })
}

/**
 * Authenticates an incoming `/api/mcp` request. Returns verified `AuthInfo`
 * on success or a ready-to-return HTTP `Response` (`401` with RFC 9728
 * `WWW-Authenticate` metadata, `403` for cross-origin requests in unauthenticated
 * `dev` mode, or `503` when MCP OAuth is disabled).
 * Browser session cookies are never inspected.
 */
export async function authenticateMcpRequest(
  request: Request,
  options: AuthenticateMcpOptions = {},
): Promise<AuthInfo | Response> {
  const mode = options.mode ?? getMcpAuthMode()

  if (mode.kind === 'disabled') {
    return Response.json(
      { error: 'service_unavailable', error_description: mode.reason },
      { status: 503, headers: MCP_CORS_HEADERS },
    )
  }

  if (mode.kind === 'dev') {
    if (isForeignOrigin(request)) {
      return mcpForeignOriginResponse()
    }
    return {
      token: 'dev-local',
      clientId: 'dev-local',
      scopes: [...MCP_SCOPES],
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      extra: { sub: 'dev-local' },
    }
  }

  const verifier = createMcpTokenVerifier(mode.config, options.keys)
  const [authorizationHeader] = (request.headers.get('authorization') ?? '').split(',')
  try {
    return await verifyBearerToken(authorizationHeader || undefined, {
      verifier,
      expectedResource: new URL(mode.config.resourceUri),
      resourceMetadataUrl: mode.config.resourceMetadataUrl,
    })
  } catch (error) {
    return withMcpCors(
      bearerAuthChallengeResponse(error, {
        requiredScopes: [MCP_READ_SCOPE],
        resourceMetadataUrl: mode.config.resourceMetadataUrl,
      }),
    )
  }
}

const WELL_KNOWN_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, MCP-Protocol-Version',
} as const

/**
 * Serves RFC 9728 Protected Resource Metadata on
 * `/.well-known/oauth-protected-resource` and
 * `/.well-known/oauth-protected-resource/api/mcp`.
 */
export function protectedResourceMetadataResponse(
  request: Request,
  mode: McpAuthMode = getMcpAuthMode(),
): Response {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: WELL_KNOWN_CORS_HEADERS })
  }

  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { Allow: 'GET, OPTIONS', ...WELL_KNOWN_CORS_HEADERS },
    })
  }

  if (mode.kind === 'disabled') {
    return Response.json(
      { error: 'service_unavailable', error_description: mode.reason },
      { status: 503, headers: WELL_KNOWN_CORS_HEADERS },
    )
  }

  if (mode.kind === 'dev') {
    return Response.json(
      { error: 'not_found', error_description: 'MCP OAuth is disabled in local dev mode.' },
      { status: 404, headers: WELL_KNOWN_CORS_HEADERS },
    )
  }

  return Response.json(
    {
      resource: mode.config.resourceUri,
      resource_name: 'Pile of Todos',
      authorization_servers: [mode.config.issuer],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
    },
    {
      headers: {
        'Cache-Control': 'public, max-age=300',
        ...WELL_KNOWN_CORS_HEADERS,
      },
    },
  )
}
