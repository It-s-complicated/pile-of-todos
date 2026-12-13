import { Archive, ArchiveRestore, Check } from '@lucide/solid'
import { For, Repeat, Show } from 'solid-js'
import type { JSX } from '@solidjs/web'

import type { Todo } from '@/db/collections'
import { useTodos } from '@/lib/todos'
import { todoWeek, weekFields, type Week } from '@/lib/weeks'

import TodoItem from './TodoItem'
import WeekSelect from './WeekSelect'

type TodoListProps = {
  todos: Todo[]
  currentWeek: Week
  /** Shown when the list is loaded and empty. */
  empty: JSX.Element
}

export default function TodoList(props: TodoListProps) {
  const store = useTodos()

  return (
    <Show when={store.isLoaded()} fallback={<TodoListSkeleton />}>
      <Show when={props.todos.length > 0} fallback={props.empty}>
        <ul role="list" class="flex flex-col gap-3">
          <For each={props.todos} keyed={(todo) => todo.id}>
            {(todo, index) => (
              <li
                class="animate-fade-in-up animation-delay-(--staggered-animation-delay)"
                style={{ '--staggered-animation-delay': `${Math.min(index() * 50, 500)}ms` }}
              >
                <TodoItem
                  todo={todo()}
                  currentWeek={props.currentWeek}
                  onUpdate={(changes) => store.updateTodo(todo().id, changes)}
                  primaryAction={
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={todo().done ? 'true' : 'false'}
                      aria-label={`${todo().done ? 'Mark incomplete' : 'Mark complete'}: ${todo().label}`}
                      class={[
                        'relative size-11 shrink-0 rounded-full border border-outline-variant/60 transition-[background-color,border-color,color,transform] duration-150 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/35 focus-visible:ring-offset-2 focus-visible:ring-offset-surface active:scale-95',
                        todo().done
                          ? 'border-primary bg-primary text-on-primary'
                          : 'bg-surface-container-low hover:border-primary/70 hover:bg-surface-container-highest',
                      ]}
                      onClick={() => store.updateTodo(todo().id, { done: !todo().done })}
                    >
                      <Show when={todo().done}>
                        <Check
                          class="animate-checkmark absolute inset-0 h-full w-full p-0.5 text-on-primary transition-transform duration-200"
                          stroke-width={3}
                          aria-hidden="true"
                        />
                      </Show>
                    </button>
                  }
                  actions={
                    <>
                      <WeekSelect
                        value={todoWeek(todo())}
                        currentWeek={props.currentWeek}
                        label={`Move task: ${todo().label}`}
                        variant="compact"
                        class="min-w-0 flex-1 sm:flex-none"
                        onChange={(week) => store.updateTodo(todo().id, weekFields(week))}
                      />
                      <button
                        type="button"
                        aria-label={`${todo().archived ? 'Unarchive' : 'Archive'}: ${todo().label}`}
                        class="inline-flex size-11 items-center justify-center rounded-full text-on-surface-variant transition-[background-color,color,transform] duration-150 hover:bg-surface-container-highest hover:text-secondary active:scale-95 sm:size-10"
                        onClick={() => store.updateTodo(todo().id, { archived: !todo().archived })}
                      >
                        <Show
                          when={todo().archived}
                          fallback={
                            <Archive class="size-4" stroke-width={1.8} aria-hidden="true" />
                          }
                        >
                          <ArchiveRestore class="size-4" stroke-width={1.8} aria-hidden="true" />
                        </Show>
                      </button>
                    </>
                  }
                />
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Show>
  )
}

export function TodoListSkeleton() {
  return (
    <div
      class="rounded-3xl border border-outline-variant/10 bg-surface-container/55 p-3 shadow-surface-rest sm:p-4"
      aria-busy="true"
      aria-live="polite"
    >
      <p class="sr-only">Loading tasks...</p>
      <div class="space-y-3">
        <Repeat count={3}>
          {() => (
            <div class="grid animate-pulse grid-cols-[auto_minmax(0,1fr)] gap-x-3 rounded-3xl border border-outline-variant/10 bg-surface-container p-4 sm:gap-x-4 sm:p-5">
              <div class="size-11 rounded-full border border-outline-variant/20 sm:size-8" />
              <div class="min-w-0 space-y-3 pt-1">
                <div class="h-4 w-10/12 rounded-full bg-surface-bright/75" />
                <div class="flex flex-col gap-3 border-t border-outline-variant/8 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div class="flex items-center gap-2">
                    <div class="size-2 rounded-full bg-surface-bright/80" />
                    <div class="h-5 w-24 rounded-full bg-surface-bright/55" />
                    <div class="h-5 w-16 rounded-full bg-surface-bright/45" />
                  </div>
                  <div class="flex items-center gap-2">
                    <div class="h-10 w-36 rounded-2xl bg-surface-bright/35" />
                    <div class="size-10 rounded-full bg-surface-bright/35" />
                  </div>
                </div>
              </div>
            </div>
          )}
        </Repeat>
      </div>
    </div>
  )
}
