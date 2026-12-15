import type { APIHandler } from 'filesystem-routing/api'

import { createTodosMcpHandler } from '../../server/mcp'
import { authenticateMcpRequest, MCP_CORS_HEADERS, withMcpCors } from '../../server/mcp-auth'

const mcpHandler = createTodosMcpHandler()

const MCP_ALLOW_HEADER = 'POST, OPTIONS'

export const POST: APIHandler = async ({ request }) => {
  const auth = await authenticateMcpRequest(request)
  if (auth instanceof Response) return withMcpCors(auth)
  const response = await mcpHandler.fetch(request, { authInfo: auth })
  return withMcpCors(response)
}

export const GET: APIHandler = () =>
  new Response('Method Not Allowed', {
    status: 405,
    headers: { Allow: MCP_ALLOW_HEADER, ...MCP_CORS_HEADERS },
  })

export const DELETE: APIHandler = () =>
  new Response('Method Not Allowed', {
    status: 405,
    headers: { Allow: MCP_ALLOW_HEADER, ...MCP_CORS_HEADERS },
  })

export const OPTIONS: APIHandler = () =>
  new Response(null, {
    status: 204,
    headers: { Allow: MCP_ALLOW_HEADER, ...MCP_CORS_HEADERS },
  })
