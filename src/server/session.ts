import 'server-only'

import type { StartRequestEvent } from '@solidjs/vite-plugin'
import { getRequestEvent } from '@solidjs/web'

import type { Session } from './auth'

declare module '@solidjs/web' {
  interface RequestEventLocals {
    /** Set by the session middleware (src/middleware.ts). */
    session?: Session | null
    sessionToken?: string | null
  }
}

/** The current request's event, with the response head for cookies. */
export function requestEvent(): StartRequestEvent {
  const event = getRequestEvent()
  if (!event) throw new Error('No request in scope')
  return event as StartRequestEvent
}

/** The signed-in session, or a 401 response thrown to the browser. */
export function requireSession(): Session {
  const session = requestEvent().locals.session
  if (!session) throw new Response('Sign in first', { status: 401 })
  return session
}
