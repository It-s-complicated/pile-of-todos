/** The part of `EventSource` this module uses, so tests can pass a fake. */
export type EventSourceLike = {
  readonly readyState: number
  addEventListener(type: string, listener: () => void): void
  close(): void
}

export type LiveUpdatesOptions = {
  /** Called when the list may have changed elsewhere: a change event, or a (re)connect. */
  onChange: () => void
  url?: string
  createEventSource?: (url: string) => EventSourceLike
  /** Runs `callback` after `delay` ms; returns a function that cancels it. */
  schedule?: (callback: () => void, delay: number) => () => void
}

const CLOSED = 2
/** Several changes in a row (a burst of queued edits) cause one refetch. */
const DEBOUNCE_MS = 150
const RECONNECT_BASE_DELAY_MS = 5_000
const RECONNECT_MAX_DELAY_MS = 60_000

function defaultSchedule(callback: () => void, delay: number) {
  const timer = setTimeout(callback, delay)
  return () => clearTimeout(timer)
}

/**
 * Listens to `GET /api/events` and calls `onChange` when another tab or
 * device changed a todo. Events carry no data, and the caller refetches, so a
 * missed event only matters until the next one: every (re)connect counts as a
 * change too. The browser retries a dropped connection by itself; when it
 * gives up (the server answered with an error), this retries with backoff.
 */
export function connectLiveUpdates(options: LiveUpdatesOptions) {
  const url = options.url ?? '/api/events'
  const createEventSource = options.createEventSource ?? ((url) => new EventSource(url))
  const schedule = options.schedule ?? defaultSchedule
  let source: EventSourceLike | null = null
  let failures = 0
  let cancelDebounce: (() => void) | null = null
  let cancelReconnect: (() => void) | null = null
  let closed = false

  function changed() {
    cancelDebounce?.()
    cancelDebounce = schedule(() => {
      cancelDebounce = null
      options.onChange()
    }, DEBOUNCE_MS)
  }

  function connect() {
    cancelReconnect?.()
    cancelReconnect = null
    const current = createEventSource(url)
    source = current

    current.addEventListener('open', () => {
      failures = 0
      changed()
    })
    current.addEventListener('todos-changed', changed)
    current.addEventListener('error', () => {
      if (current.readyState !== CLOSED || closed || source !== current) return

      failures += 1
      const delay = Math.min(RECONNECT_BASE_DELAY_MS * 2 ** (failures - 1), RECONNECT_MAX_DELAY_MS)
      cancelReconnect = schedule(connect, delay)
    })
  }

  connect()

  return {
    /** Reconnects at once if the stream has given up, e.g. when the device comes back online. */
    reconnect() {
      if (!closed && source?.readyState === CLOSED) {
        failures = 0
        connect()
      }
    },
    close() {
      closed = true
      cancelDebounce?.()
      cancelReconnect?.()
      source?.close()
    },
  }
}
