import type { APIHandler } from 'filesystem-routing/api'

import { createTodosMcpHandler } from '../../server/mcp'
import {
  authenticateMcpRequest,
  getMcpAuthMode,
  mcpMethodNotAllowedResponse,
  mcpPreflightResponse,
  withMcpCors,
} from '../../server/mcp-auth'

const mcpHandler = createTodosMcpHandler()

export const POST: APIHandler = async ({ request }) => {
  const mode = getMcpAuthMode()
  const auth = await authenticateMcpRequest(request, { mode })
  const response =
    auth instanceof Response ? auth : await mcpHandler.fetch(request, { authInfo: auth })
  return mode.kind === 'dev' ? response : withMcpCors(response)
}

export const GET: APIHandler = ({ request }) =>
  mcpMethodNotAllowedResponse(request, getMcpAuthMode())

export const DELETE: APIHandler = ({ request }) =>
  mcpMethodNotAllowedResponse(request, getMcpAuthMode())

export const OPTIONS: APIHandler = ({ request }) => mcpPreflightResponse(request, getMcpAuthMode())
