import { beforeEach, describe, expect, it } from 'vite-plus/test'

import { connectLiveUpdates, type EventSourceLike } from './live-updates'

class FakeEventSource implements EventSourceLike {
  readyState = 0
  closed = false
  private listeners = new Map<string, (() => void)[]>()

  addEventListener(type: string, listener: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }

  emit(type: 'open' | 'todos-changed' | 'error', readyState = this.readyState) {
    this.readyState = readyState
    for (const listener of this.listeners.get(type) ?? []) listener()
  }

  close() {
    this.closed = true
    this.readyState = 2
  }
}

/** Timers run only when the test says so. */
function createClock() {
  let timers: { at: number; callback: () => void }[] = []
  let now = 0

  return {
    schedule: (callback: () => void, delay: number) => {
      const timer = { at: now + delay, callback }
      timers.push(timer)
      return () => {
        timers = timers.filter((candidate) => candidate !== timer)
      }
    },
    advance(ms: number) {
      now += ms
      const due = timers.filter((timer) => timer.at <= now)
      timers = timers.filter((timer) => timer.at > now)
      for (const timer of due) timer.callback()
    },
  }
}

let sources: FakeEventSource[]
let changes: number
let clock: ReturnType<typeof createClock>

function connect() {
  return connectLiveUpdates({
    onChange: () => {
      changes += 1
    },
    createEventSource: (url) => {
      expect(url).toBe('/api/events')
      const source = new FakeEventSource()
      sources.push(source)
      return source
    },
    schedule: clock.schedule,
  })
}

beforeEach(() => {
  sources = []
  changes = 0
  clock = createClock()
})

describe('connectLiveUpdates', () => {
  it('reports one change for a burst of events', () => {
    connect()
    const source = sources[0]!

    source.emit('todos-changed')
    source.emit('todos-changed')
    clock.advance(100)
    source.emit('todos-changed')
    expect(changes).toBe(0)

    clock.advance(150)
    expect(changes).toBe(1)
  })

  it('treats every (re)connect as a change, since events may have been missed', () => {
    connect()
    const source = sources[0]!

    source.emit('open', 1)
    clock.advance(150)
    source.emit('error', 0) // The browser retries by itself.
    source.emit('open', 1)
    clock.advance(150)

    expect(changes).toBe(2)
    expect(sources).toHaveLength(1)
  })

  it('reconnects with backoff once the browser gives up', () => {
    connect()

    sources[0]!.emit('error', 2)
    clock.advance(4_999)
    expect(sources).toHaveLength(1)
    clock.advance(1)
    expect(sources).toHaveLength(2)

    sources[1]!.emit('error', 2)
    clock.advance(5_000)
    expect(sources).toHaveLength(2)
    clock.advance(5_000)
    expect(sources).toHaveLength(3)

    sources[2]!.emit('open', 1)
    clock.advance(150)
    expect(changes).toBe(1)
  })

  it('reconnects at once on request, but only when the stream gave up', () => {
    const live = connect()

    live.reconnect()
    expect(sources).toHaveLength(1)

    sources[0]!.emit('error', 2)
    live.reconnect()
    expect(sources).toHaveLength(2)

    // The scheduled retry was replaced, not added.
    clock.advance(60_000)
    expect(sources).toHaveLength(2)
  })

  it('stops on close', () => {
    const live = connect()
    sources[0]!.emit('todos-changed')

    live.close()
    clock.advance(1_000)

    expect(sources[0]!.closed).toBe(true)
    expect(changes).toBe(0)
  })
})
