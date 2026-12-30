import { beforeEach, describe, expect, it } from 'vite-plus/test'

import type { Todo } from '@/db/collections'
import { createOfflineTodoMutationQueue } from '@/lib/offline-todo-mutation-queue'
import { getSyncSummary } from '@/lib/sync-status'
import type { TodoMutationIntent, TodoMutationResult } from '@/lib/todo-mutation-intent'
import { openDatabase, type Database } from '@/server/db/client'
import { applyTodoMutation, listTodos, TodoMutationError } from '@/server/todos'
import { createMemoryStorage } from '@/test/memory-storage'

import { createTodoStore } from './todo-store'

/**
 * The store against the real server logic on an in-memory database. The
 * network can be switched off; scheduled retries are collected, not run.
 */
function createHarness(
  storage: Storage = createMemoryStorage(),
  db: Database = openDatabase(':memory:'),
) {
  const network = {
    online: true,
    reachable: true,
    signedIn: true,
    /** The server runs a newer build that doesn't know this tab's functions. */
    stale: false,
    loseNextResponse: false,
    /** While set, loading the list waits for it. */
    fetchGate: null as Promise<void> | null,
  }
  const sent: TodoMutationIntent[] = []
  /** Every call to the server, including ones that fail. */
  const calls = { count: 0 }
  const retries: { delay: number; run: () => void }[] = []

  const unauthorized = { count: 0 }
  const staleClient = { count: 0 }

  function assertReachable() {
    calls.count += 1
    if (!network.reachable) {
      throw new TypeError('Failed to fetch')
    }
    if (!network.signedIn) {
      throw new Response('Sign in first', { status: 401 })
    }
    if (network.stale) {
      // What Solid's client throws for the server's unknown-function 404.
      throw Object.assign(new Error('Server function is not part of the deployment'), {
        status: 404,
        unknownFunction: true,
      })
    }
  }

  const store = createTodoStore({
    deviceId: () => 'device-test',
    fetchTodos: async () => {
      assertReachable()
      await network.fetchGate
      return listTodos(db)
    },
    isOnline: () => network.online,
    onStaleClient: () => {
      staleClient.count += 1
    },
    onUnauthorized: () => {
      unauthorized.count += 1
    },
    queue: createOfflineTodoMutationQueue({ storage }),
    schedule: (run, delay) => {
      const retry = { delay, run }
      retries.push(retry)
      return () => retries.splice(retries.indexOf(retry), 1)
    },
    sendMutation: async (intent): Promise<TodoMutationResult> => {
      assertReachable()
      sent.push(intent)

      let result: TodoMutationResult
      try {
        result = { ok: true, ...applyTodoMutation(db, intent) }
      } catch (error) {
        if (!(error instanceof TodoMutationError)) throw error
        result = { ok: false, code: error.code, message: error.message }
      }

      if (network.loseNextResponse) {
        network.loseNextResponse = false
        throw new TypeError('Network connection lost')
      }

      return result
    },
    storage,
  })

  return { calls, db, network, retries, sent, staleClient, storage, store, unauthorized }
}

/** Lets pending promise callbacks (fetches, sends) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const ghostTodo: Todo = {
  id: '0b9f7d8e-1c2a-4b3c-8d4e-5f6a7b8c9d0e',
  label: 'Ghost',
  weekYear: null,
  weekNumber: null,
  done: false,
  archived: false,
  createdAt: 1,
  updatedAt: 1,
  deviceId: null,
  userId: null,
  deletedAt: null,
}

const labels = (todos: Todo[]) => todos.map((todo) => todo.label)

let harness: ReturnType<typeof createHarness>

beforeEach(async () => {
  harness = createHarness()
  await harness.store.start()
})

describe('createTodoStore', () => {
  it('shows a new todo at once, saves it, then drops the overlay', async () => {
    const { store, db } = harness

    store.createTodo('  Buy oat milk ', { year: 2026, week: 47 })

    expect(labels(store.getState().todos)).toEqual(['Buy oat milk'])
    expect(store.getState().pending).toHaveLength(1)

    await settle()

    expect(labels(listTodos(db))).toEqual(['Buy oat milk'])
    expect(store.getState().pending).toEqual([])
    expect(labels(store.getState().confirmed ?? [])).toEqual(['Buy oat milk'])
    expect(getSyncSummary(store.getState(), true).status).toBe('synced')
  })

  it('applies updates and deletes on top of the confirmed list', async () => {
    const { store, db } = harness
    const id = store.createTodo('Water plants', null)
    await settle()

    store.updateTodo(id, { done: true, weekYear: 2027, weekNumber: 1 })
    expect(store.getState().todos[0]).toMatchObject({ done: true, weekYear: 2027, weekNumber: 1 })
    await settle()
    expect(listTodos(db)[0]).toMatchObject({ done: true, weekYear: 2027, weekNumber: 1 })

    store.deleteTodo(id)
    expect(store.getState().todos[0]?.deletedAt).not.toBeNull()
    await settle()
    expect(listTodos(db)[0]?.deletedAt).not.toBeNull()

    store.restoreTodo(id)
    await settle()
    expect(listTodos(db)[0]?.deletedAt).toBeNull()
  })

  it('keeps changes on the device while offline and sends them in order when back', async () => {
    const { network, sent, store, db } = harness
    network.online = false
    network.reachable = false

    const id = store.createTodo('Offline task', null)
    store.updateTodo(id, { done: true })
    await settle()

    expect(sent).toEqual([])
    expect(labels(store.getState().todos)).toEqual(['Offline task'])
    expect(getSyncSummary(store.getState(), false)).toMatchObject({
      pendingCount: 2,
      status: 'queued-offline',
    })

    network.online = true
    network.reachable = true
    store.handleOnline()
    await settle()

    expect(sent.map((intent) => intent.kind)).toEqual(['create', 'update'])
    expect(listTodos(db)[0]).toMatchObject({ label: 'Offline task', done: true })
    expect(store.getState().pending).toEqual([])
  })

  it('keeps queued changes across a reload and sends them on start', async () => {
    const { network, storage, db } = harness
    network.reachable = false
    harness.store.createTodo('Survives reload', null)
    await settle()

    const reloaded = createHarness(storage, db)
    expect(labels(reloaded.store.getState().todos)).toEqual(['Survives reload'])

    await reloaded.store.start()
    await settle()

    expect(labels(listTodos(db))).toEqual(['Survives reload'])
    expect(reloaded.store.getState().pending).toEqual([])
  })

  it('starts from the cached list when the server cannot be reached', async () => {
    const { storage, db } = harness
    harness.store.createTodo('Cached', null)
    await settle()

    const offline = createHarness(storage, db)
    offline.network.reachable = false
    await offline.store.start()

    expect(offline.store.getState().confirmedSource).toBe('cache')
    expect(labels(offline.store.getState().todos)).toEqual(['Cached'])
  })

  it('reports a fresh device with no server and no cache as not loaded', async () => {
    const fresh = createHarness()
    fresh.network.reachable = false
    await fresh.store.start()

    expect(fresh.store.getState().confirmedSource).toBe('none')
    expect(getSyncSummary(fresh.store.getState(), true).status).toBe('paused')
  })

  it('retries with growing delays while the server is unreachable, up to five times', async () => {
    const { network, retries, store } = harness
    network.reachable = false

    store.createTodo('Retry me', null)
    await settle()

    expect(store.getState().lastError?.kind).toBe('retryable')
    expect(getSyncSummary(store.getState(), true)).toMatchObject({
      canRetry: true,
      degraded: 'retryable-error',
    })

    const delays: number[] = []
    while (retries.length > 0) {
      const retry = retries.shift()!
      delays.push(retry.delay)
      retry.run()
      await settle()
    }

    expect(delays).toEqual([1000, 2000, 4000, 8000])
    expect(store.getState().pending).toHaveLength(1)

    network.reachable = true
    await store.retry()

    expect(store.getState().pending).toEqual([])
    expect(store.getState().lastError).toBeNull()
  })

  it('replays offline edits after reload and a lost response without undoing a later edit', async () => {
    const { network, storage, store, db } = harness
    network.online = false
    const id = store.createTodo('Offline', null)
    store.updateTodo(id, { done: true })

    const reloaded = createHarness(storage, db)
    reloaded.network.online = false
    reloaded.network.reachable = false
    await reloaded.store.start()
    expect(reloaded.store.getState().todos).toMatchObject([{ id, label: 'Offline', done: true }])
    expect(listTodos(db)).toEqual([])

    reloaded.network.online = true
    reloaded.network.reachable = true
    reloaded.network.loseNextResponse = true
    reloaded.store.handleOnline()
    await settle()
    expect(reloaded.store.getState().lastError?.kind).toBe('retryable')
    expect(reloaded.store.getState().todos[0]?.done).toBe(true)
    expect(listTodos(db)).toMatchObject([{ id, done: false }])

    applyTodoMutation(db, {
      client: { deviceId: 'another-device' },
      kind: 'update',
      mutationId: 'rename',
      todoId: id,
      values: { label: 'Renamed', updatedAt: Date.now() },
    })
    reloaded.retries.shift()!.run()
    await settle()

    expect(reloaded.sent[1]?.mutationId).toBe(reloaded.sent[0]!.mutationId)
    expect(listTodos(db)).toMatchObject([{ id, label: 'Renamed', done: true }])
    expect(reloaded.store.getState().todos).toMatchObject([{ id, label: 'Renamed', done: true }])
    expect(reloaded.store.getState().pending).toEqual([])
  })

  it('keeps an accepted change overlaid until a refresh succeeds, without resending it', async () => {
    const { network, retries, sent, store } = harness
    const id = store.createTodo('Accepted', null)

    // Let the send through, then fail the refresh that would confirm it.
    await Promise.resolve()
    network.reachable = false
    await settle()

    expect(sent).toHaveLength(1)
    expect(store.getState().pending[0]).toMatchObject({ state: 'accepted' })
    expect(getSyncSummary(store.getState(), true).degraded).toBe('retryable-error')
    expect(store.getState().todos.map((todo) => todo.id)).toEqual([id])

    network.reachable = true
    retries.shift()!.run()
    await settle()

    expect(sent).toHaveLength(1)
    expect(store.getState().pending).toEqual([])
    expect(store.getState().confirmed?.map((todo) => todo.id)).toEqual([id])
  })

  it('drops a change the server refuses and keeps sending the rest', async () => {
    const { storage, db } = harness
    // The cache knows a todo the server doesn't (for example, a reset database).
    const ghost = ghostTodo
    storage.setItem('pile-of-todos-confirmed-todos', JSON.stringify([ghost]))
    const { network, store } = createHarness(storage, db)
    network.reachable = false
    await store.start()

    store.updateTodo(ghost.id, { done: true })
    store.createTodo('Still saved', null)
    await settle()
    network.reachable = true
    await store.retry()

    expect(store.getState().lastError).toMatchObject({ kind: 'rejected' })
    expect(store.getState().lastError?.message).toContain('was not found')
    expect(getSyncSummary(store.getState(), true).degraded).toBe('rejected')
    expect(labels(listTodos(db))).toEqual(['Still saved'])
    expect(store.getState().pending).toEqual([])

    store.dismissError()
    expect(store.getState().lastError).toBeNull()
  })

  it('sends a change queued while the previous one is being confirmed', async () => {
    const { network, store, db } = harness
    let release = () => {}
    network.fetchGate = new Promise((resolve) => {
      release = resolve
    })

    store.createTodo('First', null)
    await settle()
    // First is accepted; its confirming refresh is waiting.
    expect(store.getState().pending[0]).toMatchObject({ state: 'accepted' })

    store.createTodo('Second', null)
    network.fetchGate = null
    release()
    await settle()
    await settle()

    expect(labels(listTodos(db))).toEqual(['First', 'Second'])
    expect(store.getState().pending).toEqual([])
  })

  it('refuses a blank or too long label before queueing it', () => {
    const { store } = harness

    expect(() => store.createTodo('   ', null)).toThrow('1 to 500 characters')
    expect(() => store.createTodo('x'.repeat(501), null)).toThrow('1 to 500 characters')
    expect(store.getState().pending).toEqual([])
  })

  it('ignores a refresh response older than one already applied', async () => {
    const responses: ((todos: Todo[]) => void)[] = []
    const store = createTodoStore({
      deviceId: () => 'device-test',
      fetchTodos: () => new Promise((resolve) => responses.push(resolve)),
      isOnline: () => true,
      queue: createOfflineTodoMutationQueue({ storage: createMemoryStorage() }),
      sendMutation: () => Promise.reject(new Error('not used')),
      storage: createMemoryStorage(),
    })

    const older = store.refresh()
    const newer = store.refresh()
    responses[1]!([{ ...ghostTodo, id: 'newer', label: 'Newer' }])
    await newer
    responses[0]!([])
    await older

    expect(labels(store.getState().confirmed ?? [])).toEqual(['Newer'])
  })

  it('keeps changes queued without retrying once the session has ended', async () => {
    const { network, retries, store, unauthorized, db } = harness
    network.signedIn = false

    store.createTodo('Written while signed out', null)
    await settle()

    expect(unauthorized.count).toBe(1)
    expect(retries).toEqual([])
    expect(store.getState().pending).toHaveLength(1)
    expect(store.getState().lastError?.kind).toBe('unauthorized')
    expect(getSyncSummary(store.getState(), true)).toMatchObject({
      status: 'signed-out',
      canRetry: false,
      message: null,
    })
    expect(listTodos(db)).toEqual([])

    // Nothing more is sent until a sign-in reloads the page.
    await store.flush()
    expect(unauthorized.count).toBe(1)
  })

  it('keeps changes queued and asks for the new version after a deploy', async () => {
    const { network, retries, staleClient, store, db } = harness
    network.stale = true

    store.createTodo('Written on the old version', null)
    await settle()

    expect(staleClient.count).toBe(1)
    expect(retries).toEqual([])
    expect(store.getState().pending).toHaveLength(1)
    expect(store.getState().lastError).toEqual({
      kind: 'retryable',
      message: 'The app was updated. Loading the new version…',
    })
    expect(listTodos(db)).toEqual([])

    // Until the new version loads, nothing more reaches the server; every
    // attempt asks for the update again and keeps the message.
    const callsBefore = harness.calls.count
    store.createTodo('Also written on the old version', null)
    await settle()
    await store.retry()
    store.handleOnline()
    await settle()

    expect(harness.calls.count).toBe(callsBefore)
    expect(staleClient.count).toBe(4)
    expect(store.getState().pending).toHaveLength(2)
    expect(store.getState().lastError?.message).toBe(
      'The app was updated. Loading the new version…',
    )

    // The new version starts from the same storage and sends the changes.
    network.stale = false
    const reloaded = createHarness(harness.storage, db)
    await reloaded.store.start()
    await settle()

    expect(labels(listTodos(db)).toSorted()).toEqual([
      'Also written on the old version',
      'Written on the old version',
    ])
    expect(reloaded.store.getState().pending).toEqual([])
  })

  it('does not rewrite the confirmed snapshot on an unchanged refresh or enter syncing on an empty flush', async () => {
    const { storage, store } = harness
    store.createTodo('Keep steady', null)
    await settle()

    const originalSetItem = storage.setItem.bind(storage)
    let snapshotWrites = 0
    storage.setItem = (key, value) => {
      if (key === 'pile-of-todos-confirmed-todos') snapshotWrites += 1
      originalSetItem(key, value)
    }

    const sawFlushing: boolean[] = []
    const unsubscribe = store.subscribe((next) => {
      sawFlushing.push(next.isFlushing)
    })

    await store.refresh()
    await store.flush()

    expect(snapshotWrites).toBe(0)
    expect(sawFlushing).not.toContain(true)
    expect(getSyncSummary(store.getState(), true).status).toBe('synced')
    unsubscribe()
  })

  it('flushes mutations queued in shared storage by another tab', async () => {
    const { storage, db, store } = harness
    const otherTab = createHarness(storage, db)
    otherTab.network.online = false
    otherTab.store.createTodo('From another tab', null)

    await store.flush()

    expect(labels(listTodos(db))).toEqual(['From another tab'])
    expect(store.getState().pending).toEqual([])
  })

  it('clears stale pending overlays on refresh after another tab flushes shared storage', async () => {
    const { network, storage, db, store } = harness
    const id = store.createTodo('Original', null)
    await settle()

    network.reachable = false
    store.updateTodo(id, { label: 'Tab A edit', done: false })
    await settle()
    expect(store.getState().pending).toHaveLength(1)

    const otherTab = createHarness(storage, db)
    await otherTab.store.start()
    await settle()
    otherTab.store.updateTodo(id, { label: 'Newer edit', done: true })
    await settle()

    network.reachable = true
    await store.refresh()

    expect(store.getState().pending).toEqual([])
    expect(store.getState().todos).toMatchObject([{ id, label: 'Newer edit', done: true }])
  })

  it('clears stale pending state on flush after another tab drains shared storage', async () => {
    const { network, storage, db, store } = harness
    network.online = false
    store.createTodo('Queued offline', null)
    expect(store.getState().pending).toHaveLength(1)

    const otherTab = createHarness(storage, db)
    await otherTab.store.start()
    await settle()

    network.online = true
    await store.flush()

    expect(store.getState().pending).toEqual([])
    expect(getSyncSummary(store.getState(), true)).toMatchObject({
      pendingCount: 0,
      canRetry: false,
    })
  })
})
