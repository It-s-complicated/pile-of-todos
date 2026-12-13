import { Show, createMemo, createSignal, createUniqueId, flush } from 'solid-js'
import type { JSX } from '@solidjs/web'

import type { Todo } from '@/db/collections'
import type { TodoChanges } from '@/lib/todo-store'
import { getSchedule, type Schedule } from '@/lib/views'
import { formatWeek, todoWeek, type Week } from '@/lib/weeks'

const scheduleTones: Record<Schedule, { card: string; dot: string; badge: string }> = {
  backlog: {
    card: 'hover:border-secondary/25 group-has-[[role=checkbox]:hover]:border-secondary/20',
    dot: 'bg-secondary shadow-[0_0_0_3px_rgb(226_190_193_/_0.08)]',
    badge: 'bg-secondary-container/35 text-secondary',
  },
  current: {
    card: 'hover:border-primary/25 group-has-[[role=checkbox]:hover]:border-primary/20',
    dot: 'bg-primary shadow-[0_0_0_3px_rgb(184_203_193_/_0.08)]',
    badge: 'bg-primary-container/35 text-primary',
  },
  future: {
    card: 'hover:border-tertiary/25 group-has-[[role=checkbox]:hover]:border-tertiary/20',
    dot: 'bg-tertiary shadow-[0_0_0_3px_rgb(243_246_255_/_0.08)]',
    badge: 'bg-tertiary-container/25 text-tertiary',
  },
  past: {
    card: 'hover:border-error/30 group-has-[[role=checkbox]:hover]:border-error/20',
    dot: 'bg-error shadow-[0_0_0_3px_rgb(250_116_111_/_0.08)]',
    badge: 'bg-error-container/25 text-error',
  },
}

const scheduleLabels: Record<Schedule, string> = {
  backlog: 'Backlog',
  current: 'Current',
  future: 'Future',
  past: 'Past',
}

type TodoItemProps = {
  todo: Todo
  currentWeek: Week
  onUpdate: (changes: TodoChanges) => void
  /** The checkbox, left of the label. */
  primaryAction: JSX.Element
  /** Shown on hover or focus on wide screens, always on touch screens. */
  actions: JSX.Element
}

export default function TodoItem(props: TodoItemProps) {
  const inputId = createUniqueId()
  const helpId = `${inputId}-help`
  const [isEditing, setEditing] = createSignal(false)
  const [draft, setDraft] = createSignal('')
  // Mirrors isEditing without waiting for a flush, so a blur that follows
  // Enter or Escape doesn't save twice.
  let editing = false
  let input: HTMLTextAreaElement | undefined
  let editButton: HTMLButtonElement | undefined

  const week = createMemo(() => todoWeek(props.todo))
  const schedule = createMemo(() => getSchedule(week(), props.currentWeek))
  const tone = () => scheduleTones[schedule()]
  const scheduleBadge = () => {
    const value = week()
    return value === null
      ? 'Backlog'
      : `${formatWeek(value, props.currentWeek)} · ${scheduleLabels[schedule()]}`
  }
  const lifecycleBadge = () =>
    props.todo.archived
      ? { label: 'Archived', class: 'bg-secondary-container/25 text-secondary' }
      : props.todo.done
        ? { label: 'Complete', class: 'bg-primary-container/25 text-primary' }
        : { label: 'Active', class: 'bg-surface-container-highest text-on-surface-variant' }

  function startEdit() {
    if (props.todo.done) return

    editing = true
    setDraft(props.todo.label)
    setEditing(true)
    flush()
    input?.focus()
    input?.select()
  }

  function finishEdit(restoreFocus: boolean) {
    editing = false
    setEditing(false)

    if (restoreFocus) {
      flush()
      editButton?.focus()
    }
  }

  function saveEdit(restoreFocus = false) {
    if (!editing) return

    const label = draft().trim()
    if (label && label !== props.todo.label) {
      props.onUpdate({ label })
    }
    finishEdit(restoreFocus)
  }

  function cancelEdit() {
    if (!editing) return
    finishEdit(true)
  }

  return (
    <div
      id={props.todo.id}
      class={[
        'group grid scroll-mt-24 grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-3xl border border-outline-variant/10 bg-surface-container p-4 shadow-surface-rest transition-[background-color,border-color,box-shadow,opacity,transform] duration-200 hover:-translate-y-0.5 hover:bg-surface-container-high hover:shadow-surface-hover sm:gap-x-4 sm:p-5',
        tone().card,
      ]}
    >
      <div class="row-span-2 flex min-w-11 justify-center self-start">{props.primaryAction}</div>

      <div class="col-start-2 min-w-0 space-y-3">
        <div class="flex min-w-0 items-start gap-3 sm:min-h-10 sm:items-center">
          <Show
            when={isEditing()}
            fallback={
              <div class="min-w-0 flex-1 select-none" onDblClick={startEdit}>
                <p
                  class={[
                    'min-h-11 rounded-2xl border border-transparent px-3 py-2 text-body wrap-break-word transition-colors duration-200',
                    props.todo.done ? 'text-on-surface-variant line-through' : 'text-on-surface',
                  ]}
                >
                  {props.todo.label}
                </p>
              </div>
            }
          >
            <div class="min-w-0 flex-1">
              <label for={inputId} class="sr-only">
                Edit task label: {props.todo.label}
              </label>
              <textarea
                ref={(element) => {
                  input = element
                }}
                id={inputId}
                value={draft()}
                aria-describedby={helpId}
                rows={1}
                maxlength={500}
                class="min-h-11 w-full resize-none overflow-hidden rounded-2xl border border-outline-variant/10 bg-surface-container-highest px-3 py-2 text-body text-on-surface transition-colors duration-200 placeholder:text-on-surface-variant/70 hover:border-outline-variant/20 focus:border-primary/40 focus:ring-2 focus:ring-primary/15 focus:outline-none"
                onInput={(event) => setDraft(event.currentTarget.value)}
                onBlur={() => saveEdit()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.isComposing) {
                    event.preventDefault()
                    saveEdit(true)
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                    cancelEdit()
                  }
                }}
              />
              <p id={helpId} class="sr-only">
                Press Enter to save or Escape to cancel.
              </p>
            </div>
          </Show>

          <Show when={!props.todo.done}>
            <button
              ref={(element) => {
                editButton = element
              }}
              type="button"
              class={[
                'inline-flex min-h-8 shrink-0 items-center rounded-full px-2.5 text-tiny font-semibold tracking-label-wide text-on-surface-variant uppercase transition-[background-color,color,opacity,transform] duration-150 trim-both-cap-alphabetic hover:bg-surface-container-highest hover:text-primary focus:outline-none focus-visible:bg-surface-container-highest focus-visible:text-primary focus-visible:ring-2 focus-visible:ring-primary/35 active:scale-95 sm:pointer-events-none sm:min-h-10 sm:justify-self-end sm:px-3.5 sm:opacity-0 sm:group-focus-within:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-hover:pointer-events-auto sm:group-hover:opacity-100 sm:pointer-coarse:pointer-events-auto sm:pointer-coarse:opacity-100',
                { 'pointer-events-none invisible': isEditing() },
              ]}
              aria-hidden={isEditing() ? 'true' : undefined}
              tabindex={isEditing() ? -1 : undefined}
              aria-label={`Edit task label: ${props.todo.label}`}
              onClick={startEdit}
            >
              Edit
            </button>
          </Show>
        </div>

        <div class="flex flex-col gap-3 border-t border-outline-variant/8 pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex min-w-0 flex-wrap items-center gap-1.5">
            <span aria-hidden="true" class={['mr-1 size-2 rounded-full', tone().dot]} />
            <span
              class={[
                'rounded-full px-2.5 py-1 text-tiny font-semibold tracking-label-wide uppercase trim-both-cap-alphabetic',
                tone().badge,
              ]}
            >
              {scheduleBadge()}
            </span>
            <span
              class={[
                'rounded-full px-2.5 py-1 text-tiny font-semibold tracking-label-wide uppercase trim-both-cap-alphabetic',
                lifecycleBadge().class,
              ]}
            >
              {lifecycleBadge().label}
            </span>
          </div>

          <div class="flex min-w-0 items-center gap-2 opacity-100 transition-opacity duration-150 sm:pointer-events-none sm:justify-end sm:opacity-0 sm:group-focus-within:pointer-events-auto sm:group-focus-within:opacity-100 sm:group-hover:pointer-events-auto sm:group-hover:opacity-100 sm:pointer-coarse:pointer-events-auto sm:pointer-coarse:opacity-100">
            {props.actions}
          </div>
        </div>
      </div>
    </div>
  )
}
