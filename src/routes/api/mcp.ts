import type { APIHandler } from 'filesystem-routing/api'

import { createTodosMcpHandler } from '../../server/mcp'
import { authenticateMcpRequest } from '../../server/mcp-auth'

const mcpHandler = createTodosMcpHandler()

const MCP_ALLOW_HEADER = 'POST, OPTIONS'

export const POST: APIHandler = async ({ request }) => {
  const auth = await authenticateMcpRequest(request)
  if (auth instanceof Response) return auth
  return mcpHandler.fetch(request, { authInfo: auth })
}

export const GET: APIHandler = () =>
  new Response('Method Not Allowed', {
    status: 405,
    headers: { Allow: MCP_ALLOW_HEADER },
  })

export const DELETE: APIHandler = () =>
  new Response('Method Not Allowed', {
    status: 405,
    headers: { Allow: MCP_ALLOW_HEADER },
  })

export const OPTIONS: APIHandler = () =>
  new Response(null, {
    status: 204,
    headers: { Allow: MCP_ALLOW_HEADER },
  })
