import type { Todo } from '@/db/collections'
import type { QueuedTodoMutationEntry } from '@/lib/offline-todo-mutation-queue'

function normalizeTodo(todo: Todo): Todo {
  return {
    ...todo,
    deletedAt: todo.deletedAt ?? null,
    userId: todo.userId ?? null,
  }
}

export function sameTodo(left: Todo, right: Todo): boolean {
  return (
    left === right ||
    (left.id === right.id &&
      left.label === right.label &&
      left.weekYear === right.weekYear &&
      left.weekNumber === right.weekNumber &&
      left.done === right.done &&
      left.archived === right.archived &&
      left.createdAt === right.createdAt &&
      left.updatedAt === right.updatedAt &&
      left.deviceId === right.deviceId &&
      left.userId === right.userId &&
      left.deletedAt === right.deletedAt)
  )
}

export function mergeTodoReadModel(
  confirmedTodos: readonly Todo[],
  pendingMutations: readonly QueuedTodoMutationEntry[],
  previousTodos?: Todo[],
): Todo[] {
  const mergedTodos = new Map<string, Todo>()

  for (const todo of confirmedTodos) {
    mergedTodos.set(todo.id, normalizeTodo(todo))
  }

  if (pendingMutations.length > 0) {
    const ordered =
      pendingMutations.length > 1
        ? pendingMutations.toSorted((left, right) => left.queuedAt - right.queuedAt)
        : pendingMutations
    for (const entry of ordered) {
      mergedTodos.set(entry.mutation.todoId, normalizeTodo(entry.mutation.optimisticTodo))
    }
  }

  if (!previousTodos) {
    return [...mergedTodos.values()]
  }

  const previousById = new Map(previousTodos.map((todo) => [todo.id, todo]))
  const nextTodos: Todo[] = []
  let sameOrderAndRefs = previousTodos.length === mergedTodos.size
  let index = 0

  for (const todo of mergedTodos.values()) {
    const previous = previousById.get(todo.id)
    const reused = previous && sameTodo(previous, todo) ? previous : todo
    if (sameOrderAndRefs && reused !== previousTodos[index]) {
      sameOrderAndRefs = false
    }
    nextTodos.push(reused)
    index += 1
  }

  return sameOrderAndRefs ? previousTodos : nextTodos
}
