import type { APIHandler } from 'filesystem-routing/api'

import { createTodoEventStream } from '../../server/events'

// Live updates: an EventSource in every open tab listens here. The session
// middleware has already looked up the cookie.
export const GET: APIHandler = ({ request, locals }) =>
  (locals as { session?: unknown }).session
    ? createTodoEventStream(request.signal)
    : new Response('Sign in first', { status: 401 })
