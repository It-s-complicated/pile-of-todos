import { useLocation, useNavigate, useSearchParams } from '@solidjs/router'
import { Show, createEffect, createMemo, createSignal, createUniqueId, flush } from 'solid-js'
import * as v from 'valibot'

import { todoLabelSchema } from '@/db/collections'
import { getSharedTodoLabel } from '@/lib/shared-todo'
import { useTodos } from '@/lib/todos'
import { laneForWeek } from '@/lib/views'
import type { Week } from '@/lib/weeks'

import WeekSelect from './WeekSelect'

const SHARE_PARAMS = ['share_title', 'share_text', 'share_url'] as const

/**
 * The composer pinned to the bottom of every lane. `?add=1` (the "Add task"
 * shortcut) focuses it; the share target's parameters fill it with the
 * shared text for the backlog and are then removed from the URL.
 */
export default function NewTodoForm(props: { currentWeek: Week }) {
  const store = useTodos()
  const navigate = useNavigate()
  const location = useLocation()
  const [, setSearch] = useSearchParams()
  // Router 2.0.1 lazily creates per-key query memos on an ancestor owner.
  // Keep the read here in the composer and let the router merge writes.
  const search = createMemo(() => new URLSearchParams(location.search))
  const id = createUniqueId()
  const [label, setLabel] = createSignal('')
  const [week, setWeek] = createSignal<Week | null>(() => props.currentWeek)
  const [error, setError] = createSignal<string | null>(null)
  let input: HTMLTextAreaElement | undefined

  createEffect(
    () => search().get('add'),
    (add) => {
      if (add === '1') input?.focus()
    },
  )

  createEffect(
    () =>
      getSharedTodoLabel(
        Object.fromEntries(SHARE_PARAMS.map((key) => [key, search().getAll(key)])),
      ),
    (shared) => {
      if (!shared) return

      setLabel(shared)
      setWeek(null)
      setError(null)
      setSearch(Object.fromEntries(SHARE_PARAMS.map((key) => [key, undefined])), {
        replace: true,
      })
      input?.focus()
    },
  )

  function submit() {
    const result = v.safeParse(todoLabelSchema, label().trim())

    if (!result.success) {
      setError(result.issues[0].message)
      return
    }

    const chosen = week()
    let todoId: string
    try {
      todoId = store.createTodo(result.output, chosen)
    } catch (error) {
      // Saving the queue failed (storage full or blocked): keep the draft.
      setError(error instanceof Error ? error.message : 'Unable to create todo.')
      return
    }

    setLabel('')
    setWeek(props.currentWeek)
    setError(null)
    flush()
    input?.focus()
    navigate(`${laneForWeek(chosen, props.currentWeek)}#${todoId}`)
  }

  return (
    <form
      class="sticky bottom-3 z-30 mx-auto mb-3 w-[min(100%-1rem,48rem)] sm:bottom-4 sm:mb-4"
      autocomplete="off"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div class="max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain rounded-3xl border border-outline-variant/10 bg-surface-container/90 p-3 shadow-floating backdrop-blur-2xl sm:p-3.5">
        <Show when={error()}>
          {(message) => (
            <div
              aria-live="polite"
              class="animate-shake mb-3 flex items-center gap-2 rounded-2xl border border-error/20 bg-error-container/30 px-4 py-3 text-supporting text-on-error-container"
            >
              <span class="font-semibold text-error">Error:</span>
              <span>{message()}</span>
            </div>
          )}
        </Show>

        <div class="grid grid-cols-1 items-end gap-3 min-[30rem]:grid-cols-[minmax(0,1fr)_auto]">
          <div class="space-y-1.5">
            <label
              for={`${id}-new`}
              class="block text-tiny font-semibold tracking-label-wider text-on-surface-variant uppercase"
            >
              New Task
            </label>
            <textarea
              ref={(element) => {
                input = element
              }}
              id={`${id}-new`}
              name="label"
              value={label()}
              placeholder="What needs to be done?"
              rows={1}
              required
              class="block field-sizing-content max-h-40 min-h-13 w-full resize-y rounded-2xl border border-outline-variant/10 bg-surface-container-highest px-4 py-3 text-body text-on-surface focus:border-primary/40 focus:ring-2 focus:ring-primary/15 focus:outline-none"
              onInput={(event) => setLabel(event.currentTarget.value)}
              onKeyDown={(event) => {
                const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey
                if (event.key !== 'Enter' || modified || event.isComposing) return

                event.preventDefault()
                submit()
              }}
            />
          </div>
          <button
            type="submit"
            class="inline-flex h-12 w-full items-center justify-center rounded-2xl bg-primary px-5 py-0 text-control font-semibold tracking-label whitespace-nowrap text-on-primary uppercase transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary-high hover:shadow-primary-lift active:translate-y-0 min-[30rem]:h-13 min-[30rem]:w-auto"
          >
            Add Task
          </button>
        </div>

        <Show when={label().trim().length > 0}>
          <div class="animate-fade-in-up mt-3 flex flex-wrap items-end gap-3">
            <WeekSelect
              id={`${id}-week`}
              value={week()}
              currentWeek={props.currentWeek}
              helper="New tasks go to the selected lane."
              onChange={setWeek}
            />
          </div>
        </Show>
      </div>
    </form>
  )
}
