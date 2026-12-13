import { describe, expect, it } from 'vite-plus/test'

import { createTodoEventStream, emitTodosChanged } from './events'

async function read(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const { value } = await reader.read()
  return new TextDecoder().decode(value)
}

describe('todo event stream', () => {
  it('streams a todos-changed event per change until the browser goes away', async () => {
    const abort = new AbortController()
    const response = createTodoEventStream(abort.signal)

    expect(response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
    expect(response.headers.get('cache-control')).toContain('no-cache')

    const reader = response.body!.getReader()
    expect(await read(reader)).toBe('retry: 3000\n: connected\n\n')

    emitTodosChanged()
    expect(await read(reader)).toBe('event: todos-changed\ndata: \n\n')

    abort.abort()
    expect(await reader.read()).toEqual({ done: true, value: undefined })
    // A change after the stream closed reaches no one and throws nothing.
    emitTodosChanged()
  })

  it('sends every change to every open stream', async () => {
    const streams = [new AbortController(), new AbortController()].map((abort) => ({
      abort,
      reader: createTodoEventStream(abort.signal).body!.getReader(),
    }))
    for (const { reader } of streams) await read(reader)

    emitTodosChanged()

    for (const { abort, reader } of streams) {
      expect(await read(reader)).toContain('todos-changed')
      abort.abort()
    }
  })
})
