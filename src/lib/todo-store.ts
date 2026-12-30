import * as v from 'valibot'

import { todoSchema, type Todo } from '@/db/collections'
import type {
  OfflineTodoMutationQueue,
  QueuedTodoMutation,
  QueuedTodoMutationEntry,
} from '@/lib/offline-todo-mutation-queue'
import type { TodoMutationIntent, TodoMutationResult } from '@/lib/todo-mutation-intent'
import { isStaleClient } from '@/lib/stale-client'
import { mergeTodoReadModel, sameTodo } from '@/lib/todo-read-model-overlay'
import { isUnauthorized } from '@/lib/unauthorized'
import { weekFields, type Week } from '@/lib/weeks'

/** One person uses the app, so every queued mutation shares one partition. */
const PARTITION = 'local'
const SNAPSHOT_STORAGE_KEY = 'pile-of-todos-confirmed-todos'
const REQUEST_TIMEOUT_MS = 10_000
const MAX_AUTO_RETRIES = 5
const RETRY_BASE_DELAY_MS = 1_000

export type TodoStoreError = {
  /** `retryable`: the server couldn't be reached; the queue retries.
   *  `rejected`: the server refused a change; it was dropped from the queue.
   *  `unauthorized`: the session ended; changes wait until the next sign-in. */
  kind: 'rejected' | 'retryable' | 'unauthorized'
  message: string
}

export type TodoStoreState = {
  /** Last list the server confirmed, or null before one has been loaded. */
  confirmed: Todo[] | null
  /** Where `confirmed` came from: nowhere yet, this device's cache, or the server. */
  confirmedSource: 'cache' | 'none' | 'server'
  isFlushing: boolean
  lastError: TodoStoreError | null
  /** Changes not yet confirmed by a refresh, oldest first. */
  pending: QueuedTodoMutationEntry[]
  /** Confirmed todos with pending changes applied: what the UI shows. */
  todos: Todo[]
}

export type TodoChanges = Partial<
  Pick<Todo, 'archived' | 'deletedAt' | 'done' | 'label' | 'weekNumber' | 'weekYear'>
>

export type TodoStoreOptions = {
  deviceId: () => string
  fetchTodos: () => Promise<Todo[]>
  isOnline: () => boolean
  now?: () => number
  /** Called when the server runs a newer build that this tab can't call. */
  onStaleClient?: () => void
  /** Called when the server says this browser is no longer signed in. */
  onUnauthorized?: () => void
  queue: OfflineTodoMutationQueue
  /** Runs `callback` after `delay` ms; returns a function that cancels it. */
  schedule?: (callback: () => void, delay: number) => () => void
  sendMutation: (intent: TodoMutationIntent) => Promise<TodoMutationResult>
  storage?: Storage | null
}

const snapshotSchema = v.array(todoSchema)

function defaultSchedule(callback: () => void, delay: number) {
  const timer = setTimeout(callback, delay)
  return () => clearTimeout(timer)
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined

  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), REQUEST_TIMEOUT_MS)
    }),
  ]).finally(() => clearTimeout(timer))
}

function readSnapshot(storage: Storage | null): Todo[] | null {
  try {
    const stored = storage?.getItem(SNAPSHOT_STORAGE_KEY)
    const result = stored ? v.safeParse(snapshotSchema, JSON.parse(stored)) : null
    return result?.success ? result.output : null
  } catch {
    return null
  }
}

function writeSnapshot(storage: Storage | null, todos: Todo[]) {
  try {
    storage?.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(todos))
  } catch {
    // A full or blocked storage only costs the offline start.
  }
}

function toIntent(mutation: QueuedTodoMutation, deviceId: string): TodoMutationIntent {
  return {
    client: { deviceId: mutation.optimisticTodo.deviceId ?? deviceId },
    kind: mutation.kind,
    mutationId: mutation.mutationId,
    todoId: mutation.todoId,
    values: mutation.kind === 'create' ? mutation.values : mutation.updates,
  }
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

function sameTodoList(left: readonly Todo[], right: readonly Todo[]): boolean {
  return left.length === right.length && left.every((todo, index) => sameTodo(todo, right[index]!))
}

function sameError(left: TodoStoreError | null, right: TodoStoreError | null): boolean {
  return (
    left === right ||
    (left !== null && right !== null && left.kind === right.kind && left.message === right.message)
  )
}

function samePendingList(
  left: readonly QueuedTodoMutationEntry[],
  right: readonly QueuedTodoMutationEntry[],
): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((entry, index) => {
        const candidate = right[index]!
        return (
          entry.partitionKey === candidate.partitionKey &&
          entry.mutation.mutationId === candidate.mutation.mutationId &&
          entry.state === candidate.state &&
          entry.queuedAt === candidate.queuedAt &&
          entry.updatedAt === candidate.updatedAt &&
          entry.acceptedAt === candidate.acceptedAt &&
          sameTodo(entry.mutation.optimisticTodo, candidate.mutation.optimisticTodo)
        )
      }))
  )
}

/**
 * The browser's todo data: the confirmed list, the durable queue of changes
 * not yet confirmed, and the loop that sends them. Changes show immediately
 * (optimistic), survive reloads in localStorage, are sent in order, and stay
 * overlaid until a refresh that started after the server accepted them.
 */
export function createTodoStore(options: TodoStoreOptions) {
  const { queue } = options
  const now = options.now ?? Date.now
  const schedule = options.schedule ?? defaultSchedule
  const storage =
    options.storage === undefined
      ? typeof localStorage === 'undefined'
        ? null
        : localStorage
      : options.storage
  const listeners = new Set<(state: TodoStoreState) => void>()

  const cached = readSnapshot(storage)
  let confirmed = cached
  let confirmedSource: TodoStoreState['confirmedSource'] = cached ? 'cache' : 'none'
  let pending = queue.list(PARTITION)
  let isFlushing = false
  let lastError: TodoStoreError | null = null
  let retryCount = 0
  /** Set once the server turned out to run a newer build; a reload clears it. */
  let staleClient = false
  let cancelRetry: (() => void) | null = null
  let refreshSequence = 0
  let appliedRefresh = 0
  let state = buildState()

  function setPending(nextPending: QueuedTodoMutationEntry[]) {
    if (!samePendingList(pending, nextPending)) {
      pending = nextPending
    }
  }

  function buildState(previousTodos?: Todo[]): TodoStoreState {
    const todos =
      previousTodos !== undefined && state.confirmed === confirmed && state.pending === pending
        ? previousTodos
        : mergeTodoReadModel(confirmed ?? [], pending, previousTodos)

    return {
      confirmed,
      confirmedSource,
      isFlushing,
      lastError,
      pending,
      todos,
    }
  }

  function emit() {
    if (
      state.confirmed === confirmed &&
      state.confirmedSource === confirmedSource &&
      state.isFlushing === isFlushing &&
      sameError(state.lastError, lastError) &&
      state.pending === pending
    ) {
      return
    }

    state = buildState(state.todos)

    for (const listener of listeners) {
      listener(state)
    }
  }

  function failUnauthorized() {
    clearScheduledRetry()
    lastError = { kind: 'unauthorized', message: 'Signed out. Sign in again to sync your changes.' }
    options.onUnauthorized?.()
  }

  /**
   * Sending again can't help until the new version is loaded: changes stay
   * queued, and every later send or retry asks for the update instead.
   */
  function failStaleClient() {
    staleClient = true
    clearScheduledRetry()
    lastError = { kind: 'retryable', message: 'The app was updated. Loading the new version…' }
    options.onStaleClient?.()
  }

  function clearScheduledRetry() {
    cancelRetry?.()
    cancelRetry = null
  }

  function failRetryable(message: string) {
    clearScheduledRetry()
    lastError = { kind: 'retryable', message }
    retryCount += 1

    if (retryCount < MAX_AUTO_RETRIES) {
      cancelRetry = schedule(
        () => {
          cancelRetry = null
          void flush()
        },
        RETRY_BASE_DELAY_MS * 2 ** (retryCount - 1),
      )
    }
  }

  function clearRetryableError() {
    retryCount = 0

    if (lastError?.kind === 'retryable') {
      lastError = null
    }
  }

  /**
   * Loads the confirmed list. Responses can arrive out of order; only one
   * newer than the last applied replaces it. Resolves false on failure.
   */
  async function refresh(): Promise<boolean> {
    if (staleClient) return false

    const sequence = ++refreshSequence

    try {
      const todos = await withTimeout(options.fetchTodos(), 'Loading todos timed out')

      if (sequence > appliedRefresh) {
        appliedRefresh = sequence
        const unchanged = confirmed !== null && sameTodoList(confirmed, todos)
        const wasServer = confirmedSource === 'server'
        if (!unchanged) {
          confirmed = todos
        }
        confirmedSource = 'server'
        if (!unchanged || !wasServer) {
          writeSnapshot(storage, confirmed!)
        }
        emit()
      }

      return true
    } catch (error) {
      if (isUnauthorized(error)) {
        failUnauthorized()
        emit()
      } else if (isStaleClient(error)) {
        failStaleClient()
        emit()
      }
      return false
    }
  }

  /** Sends queued changes in order, then confirms accepted ones with one refresh. */
  async function flush(refreshQueue = true): Promise<void> {
    // Signing in again reloads the page, which starts a new store.
    if (isFlushing || !options.isOnline() || lastError?.kind === 'unauthorized') {
      return
    }

    if (staleClient) {
      failStaleClient()
      emit()
      return
    }

    if (refreshQueue) {
      setPending(queue.list(PARTITION))
    }

    if (pending.length === 0) {
      clearRetryableError()
      emit()
      return
    }

    clearScheduledRetry()
    isFlushing = true
    emit()

    try {
      for (;;) {
        const next = pending.find((entry) => entry.state === 'queued')

        if (!next) {
          break
        }

        let result: TodoMutationResult

        try {
          result = await withTimeout(
            options.sendMutation(toIntent(next.mutation, options.deviceId())),
            'Saving a change timed out',
          )
        } catch (error) {
          if (isUnauthorized(error)) failUnauthorized()
          else if (isStaleClient(error)) failStaleClient()
          else failRetryable(errorMessage(error, 'Could not reach the server'))
          return
        }

        if (result.ok) {
          setPending(
            queue.save({ ...next, acceptedAt: now(), state: 'accepted', updatedAt: now() }),
          )
        } else {
          // The server will never accept this change; keeping it would block
          // every change queued after it.
          setPending(queue.remove(PARTITION, [next.mutation.mutationId]))
          lastError = { kind: 'rejected', message: `A change was not saved: ${result.message}` }
        }

        emit()
      }

      // Only remove IDs already accepted when this refresh starts.
      const accepted = pending
        .filter((entry) => entry.state === 'accepted')
        .map((entry) => entry.mutation.mutationId)

      if (accepted.length > 0) {
        if (!(await refresh())) {
          if (lastError?.kind !== 'unauthorized' && !staleClient) {
            failRetryable('Could not load the saved todos')
          }
          return
        }

        setPending(queue.remove(PARTITION, accepted))
      }

      clearRetryableError()
    } finally {
      isFlushing = false
      emit()
    }

    // Changes queued while this pass was confirming (after its send loop)
    // still need a pass of their own.
    const leftover = pending.some((entry) => entry.state === 'queued')
    if (leftover && lastError?.kind !== 'retryable') {
      await flush(false)
    }
  }

  function enqueue(mutation: QueuedTodoMutation) {
    const queuedAt = now()

    setPending(
      queue.save({
        acceptedAt: null,
        mutation,
        partitionKey: PARTITION,
        queuedAt,
        state: 'queued',
        updatedAt: queuedAt,
      }),
    )
    clearRetryableError()
    clearScheduledRetry()
    emit()
    void flush(false)
  }

  function findTodo(id: string): Todo {
    const todo = state.todos.find((candidate) => candidate.id === id)

    if (!todo) {
      throw new Error(`Todo ${id} does not exist`)
    }

    return todo
  }

  function normalizeLabel(label: string) {
    const trimmed = label.trim()

    if (trimmed.length === 0 || trimmed.length > 500) {
      throw new Error('A todo needs 1 to 500 characters')
    }

    return trimmed
  }

  function updateTodo(id: string, changes: TodoChanges) {
    const existing = findTodo(id)
    const updates = {
      ...changes,
      ...(changes.label !== undefined && { label: normalizeLabel(changes.label) }),
      updatedAt: now(),
    }

    enqueue({
      kind: 'update',
      mutationId: crypto.randomUUID(),
      optimisticTodo: { ...existing, ...updates, deviceId: options.deviceId() },
      todoId: id,
      updates,
    })
  }

  return {
    getState: () => state,

    subscribe: (listener: (state: TodoStoreState) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    /** Loads the list and sends anything left in the queue from earlier. */
    start: async () => {
      await refresh()
      await flush()
    },

    refresh,
    flush: () => flush(),

    /** Sends again now, resetting the automatic retry count. */
    retry: () => {
      clearRetryableError()
      const result = flush()
      emit()
      return result
    },

    dismissError: () => {
      lastError = null
      emit()
    },

    handleOnline: () => {
      clearRetryableError()
      void refresh()
      void flush()
      emit()
    },

    handleOffline: () => {
      clearScheduledRetry()
    },

    createTodo: (label: string, week: Week | null, id: string = crypto.randomUUID()) => {
      const timestamp = now()
      const todo: Todo = {
        id,
        label: normalizeLabel(label),
        ...weekFields(week),
        done: false,
        archived: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        deviceId: options.deviceId(),
        userId: null,
        deletedAt: null,
      }

      enqueue({
        kind: 'create',
        mutationId: crypto.randomUUID(),
        optimisticTodo: todo,
        todoId: id,
        values: {
          archived: todo.archived,
          createdAt: todo.createdAt,
          deletedAt: todo.deletedAt,
          done: todo.done,
          label: todo.label,
          updatedAt: todo.updatedAt,
          weekNumber: todo.weekNumber,
          weekYear: todo.weekYear,
        },
      })

      return id
    },

    updateTodo,

    deleteTodo: (id: string) => {
      const existing = findTodo(id)
      const timestamp = now()

      enqueue({
        kind: 'delete',
        mutationId: crypto.randomUUID(),
        optimisticTodo: {
          ...existing,
          deletedAt: timestamp,
          updatedAt: timestamp,
          deviceId: options.deviceId(),
        },
        todoId: id,
        updates: { deletedAt: timestamp, updatedAt: timestamp },
      })
    },

    restoreTodo: (id: string) => {
      updateTodo(id, { deletedAt: null })
    },
  }
}
