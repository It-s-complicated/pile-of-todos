import 'server-only'

type Listener = () => void

// Kept on globalThis: in `vp dev` a module can be loaded again (an edit, or
// the server-function and API-route graphs each loading it), and a second
// copy of the set would leave open streams listening to nothing.
const key = Symbol.for('pile-of-todos.todo-change-listeners')
const listeners: Set<Listener> =
  ((globalThis as Record<symbol, unknown>)[key] as Set<Listener> | undefined) ?? new Set()
;(globalThis as Record<symbol, unknown>)[key] = listeners

/** Calls `listener` after every accepted todo change; returns the unsubscribe. */
export function onTodosChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function emitTodosChanged() {
  for (const listener of listeners) {
    listener()
  }
}

export const HEARTBEAT_INTERVAL_MS = 20_000

/**
 * A server-sent event stream: a `todos-changed` event after every accepted
 * change, and a comment every 20 s so proxies keep the connection open. It
 * carries no data; the browser refetches the list. Closes when `signal`
 * aborts (the browser went away).
 */
export function createTodoEventStream(signal: AbortSignal): Response {
  const encoder = new TextEncoder()
  let cleanup = () => {}

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text))
        } catch {
          cleanup()
        }
      }
      const unsubscribe = onTodosChanged(() => send('event: todos-changed\ndata: \n\n'))
      const heartbeat = setInterval(() => send(': heartbeat\n\n'), HEARTBEAT_INTERVAL_MS)

      cleanup = () => {
        unsubscribe()
        clearInterval(heartbeat)
        signal.removeEventListener('abort', close)
      }
      const close = () => {
        cleanup()
        try {
          controller.close()
        } catch {
          // Already closed.
        }
      }
      signal.addEventListener('abort', close)

      // Reconnect after 3 s if the connection drops; the comment flushes the
      // headers, so the browser's `open` fires at once.
      send('retry: 3000\n: connected\n\n')
    },
    cancel() {
      cleanup()
    },
  })

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Tells nginx-style proxies not to buffer the stream.
      'X-Accel-Buffering': 'no',
    },
  })
}
