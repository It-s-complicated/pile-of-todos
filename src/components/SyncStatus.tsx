import { RefreshCcw } from '@lucide/solid'
import { Show, createMemo } from 'solid-js'

import { useTodos } from '@/lib/todos'

/** The sync pill in the "More views" panel. */
export default function SyncStatus() {
  const todos = useTodos()
  const indicator = createMemo(() => {
    const sync = todos.sync()

    if (sync.degraded === 'retryable-error') {
      return { dot: 'bg-secondary', text: 'Retry pending', tone: 'text-secondary' }
    }

    switch (sync.status) {
      case 'signed-out':
        return {
          dot: 'bg-secondary',
          text: sync.pendingCount > 0 ? `Signed out · ${sync.pendingCount} waiting` : 'Signed out',
          tone: 'text-secondary',
        }
      case 'queued-offline':
        return {
          dot: 'bg-secondary',
          text: `${sync.queuedCount} queued offline`,
          tone: 'text-secondary',
        }
      case 'syncing':
        return {
          dot: 'bg-tertiary animate-pulse',
          text: 'Syncing pending changes',
          tone: 'text-tertiary',
        }
      case 'awaiting-confirmation':
        return {
          dot: 'bg-primary animate-pulse',
          text: `${sync.acceptedCount} awaiting confirmation`,
          tone: 'text-primary',
        }
    }

    if (!todos.isOnline()) {
      return { dot: 'bg-outline', text: 'Offline', tone: 'text-on-surface-variant' }
    }

    if (sync.status === 'paused') {
      return { dot: 'bg-on-surface-variant', text: 'Paused', tone: 'text-on-surface-variant' }
    }

    return { dot: 'bg-primary', text: 'Synced', tone: 'text-primary' }
  })

  return (
    <div
      class="flex min-h-10 w-full items-center gap-2 rounded-full border border-outline-variant/10 bg-surface-container/80 px-3 py-2 text-caption shadow-surface-rest"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div class={['size-2 rounded-full transition-colors duration-200', indicator().dot]} />
      <span class={['font-semibold tracking-label-wide uppercase', indicator().tone]}>
        {indicator().text}
      </span>
      <Show when={todos.sync().canRetry}>
        <button
          type="button"
          class="inline-flex min-h-8 items-center gap-1 rounded-full bg-surface-container-highest px-2.5 py-1 text-tiny font-semibold tracking-label-wide text-on-surface uppercase transition-all duration-150 hover:bg-surface-bright active:scale-[0.98]"
          onClick={() => void todos.retrySync()}
        >
          <RefreshCcw class="size-3" stroke-width={2} aria-hidden="true" />
          <span>Retry</span>
        </button>
      </Show>
    </div>
  )
}
