import { describe, expect, it } from 'vite-plus/test'

import type { QueuedTodoMutationEntry } from '@/lib/offline-todo-mutation-queue'
import type { TodoStoreState } from '@/lib/todo-store'

import { getSyncSummary } from './sync-status'

function entry(state: QueuedTodoMutationEntry['state']) {
  return { state } as QueuedTodoMutationEntry
}

function storeState(overrides: Partial<TodoStoreState> = {}): TodoStoreState {
  return {
    confirmed: [],
    confirmedSource: 'server',
    isFlushing: false,
    lastError: null,
    pending: [],
    todos: [],
    ...overrides,
  }
}

describe('getSyncSummary', () => {
  it('is synced with nothing pending', () => {
    expect(getSyncSummary(storeState(), true)).toEqual({
      acceptedCount: 0,
      canRetry: false,
      degraded: 'none',
      message: null,
      pendingCount: 0,
      queuedCount: 0,
      status: 'synced',
    })
  })

  it('reports changes kept on the device while offline', () => {
    expect(getSyncSummary(storeState({ pending: [entry('queued')] }), false)).toMatchObject({
      canRetry: false,
      queuedCount: 1,
      status: 'queued-offline',
    })
  })

  it('is paused while offline with nothing queued', () => {
    expect(getSyncSummary(storeState(), false).status).toBe('paused')
  })

  it('is paused until a list has been loaded', () => {
    expect(getSyncSummary(storeState({ confirmedSource: 'none' }), true).status).toBe('paused')
  })

  it('reports syncing while changes are being sent', () => {
    const summary = getSyncSummary(
      storeState({ isFlushing: true, pending: [entry('queued')] }),
      true,
    )

    expect(summary).toMatchObject({ canRetry: false, status: 'syncing' })
  })

  it('reports accepted changes awaiting confirmation', () => {
    expect(
      getSyncSummary(storeState({ pending: [entry('accepted'), entry('queued')] }), true),
    ).toMatchObject({ acceptedCount: 1, queuedCount: 1, status: 'awaiting-confirmation' })
  })

  it('pauses on a retryable error and offers a retry', () => {
    const summary = getSyncSummary(
      storeState({
        lastError: { kind: 'retryable', message: 'Failed to fetch' },
        pending: [entry('queued')],
      }),
      true,
    )

    expect(summary).toMatchObject({
      canRetry: true,
      degraded: 'retryable-error',
      message: 'Failed to fetch',
      status: 'paused',
    })
  })

  it('reports a refused change without pausing the queue', () => {
    const summary = getSyncSummary(
      storeState({ lastError: { kind: 'rejected', message: 'A change was not saved' } }),
      true,
    )

    expect(summary).toMatchObject({ degraded: 'rejected', status: 'synced' })
  })
})
