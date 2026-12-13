import type { TodoStoreState } from '@/lib/todo-store'

export type SyncStatus =
  | 'awaiting-confirmation'
  | 'paused'
  | 'queued-offline'
  | 'syncing'
  | 'synced'
  | 'signed-out'
export type DegradedStatus = 'none' | 'rejected' | 'retryable-error'

export type SyncSummary = {
  /** Changes the server accepted that a refresh hasn't confirmed yet. */
  acceptedCount: number
  canRetry: boolean
  degraded: DegradedStatus
  message: string | null
  pendingCount: number
  /** Changes not sent yet. */
  queuedCount: number
  status: SyncStatus
}

/** What the sync indicator shows, derived from the store and the browser's connectivity. */
export function getSyncSummary(state: TodoStoreState, isOnline: boolean): SyncSummary {
  const queuedCount = state.pending.filter((entry) => entry.state === 'queued').length
  const acceptedCount = state.pending.length - queuedCount
  const degraded: DegradedStatus =
    state.lastError?.kind === 'retryable'
      ? 'retryable-error'
      : state.lastError?.kind === 'rejected'
        ? 'rejected'
        : 'none'

  let status: SyncStatus

  if (state.lastError?.kind === 'unauthorized') {
    status = 'signed-out'
  } else if (queuedCount > 0 && !isOnline) {
    status = 'queued-offline'
  } else if (state.isFlushing) {
    status = 'syncing'
  } else if (acceptedCount > 0 && degraded !== 'retryable-error') {
    status = 'awaiting-confirmation'
  } else if (!isOnline || degraded === 'retryable-error' || state.confirmedSource === 'none') {
    status = 'paused'
  } else {
    status = 'synced'
  }

  return {
    acceptedCount,
    canRetry:
      isOnline &&
      state.pending.length > 0 &&
      !state.isFlushing &&
      state.lastError?.kind !== 'unauthorized',
    degraded,
    // Signing out shows in the status pill and the sign-in prompt, not as an error.
    message: state.lastError?.kind === 'unauthorized' ? null : (state.lastError?.message ?? null),
    pendingCount: state.pending.length,
    queuedCount,
    status,
  }
}
