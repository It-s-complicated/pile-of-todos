import { Match, Switch, createMemo } from 'solid-js'

import { useAuth } from '@/lib/auth'
import { useTodos } from '@/lib/todos'
import { getView, todosInView, type ViewPath } from '@/lib/views'
import { getCurrentWeek } from '@/lib/weeks'

import TodoList, { TodoListSkeleton } from './TodoList'
import TodoListEmpty from './TodoListEmpty'

/** One lane's page: its todos, or its empty state. */
export default function TodoLane(props: { path: ViewPath }) {
  const auth = useAuth()
  const store = useTodos()
  const currentWeek = getCurrentWeek()
  const view = createMemo(() => getView(props.path))
  const todos = createMemo(() => todosInView(store.todos(), view(), currentWeek))

  return (
    <Switch fallback={<TodoListSkeleton />}>
      <Match when={auth.status() === 'signed-out'}>
        <TodoListEmpty
          title="Signed out"
          subtitle="Your tasks are waiting behind the GitHub sign-in."
          hint="Sign in below to see and plan them."
        />
      </Match>
      <Match when={auth.status() === 'signed-in'}>
        <TodoList
          todos={todos()}
          currentWeek={currentWeek}
          empty={<TodoListEmpty title={view().empty.title} subtitle={view().empty.subtitle} />}
        />
      </Match>
    </Switch>
  )
}
