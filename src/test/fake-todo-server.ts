import type { Todo } from '@/db/collections'
import type { Me } from '@/lib/auth-api'
import type { TodoMutationIntent, TodoMutationResult } from '@/lib/todo-mutation-intent'

/**
 * Stands in for the server functions in component tests: an in-memory todo
 * list that applies intents like the real server, minus validation, and a
 * session. `refuseNext` makes the next mutation come back refused; signed
 * out, todo calls throw a 401 like the real ones.
 */
export function createFakeTodoServer() {
  const server = {
    todos: [] as Todo[],
    refuseNext: null as string | null,
    signedIn: true,
    signInRequests: [] as string[],

    getMe: async (): Promise<Me> =>
      server.signedIn
        ? { signedIn: true, displayName: 'octocat' }
        : { signedIn: false, displayName: null },

    startGithubSignIn: async (returnTo: string) => {
      server.signInRequests.push(returnTo)
      return 'https://github.com/login/oauth/authorize'
    },

    fetchTodos: async (): Promise<Todo[]> => {
      requireSession()
      return structuredClone(server.todos)
    },

    sendTodoMutation: async (intent: TodoMutationIntent): Promise<TodoMutationResult> => {
      requireSession()
      if (server.refuseNext) {
        const message = server.refuseNext
        server.refuseNext = null
        return { ok: false, code: 'not-found', message }
      }

      const { createdAt, updatedAt, ...values } = intent.values
      const existing = server.todos.find((todo) => todo.id === intent.todoId)

      if (intent.kind === 'create') {
        server.todos.push({
          id: intent.todoId,
          label: values.label ?? '',
          weekYear: values.weekYear ?? null,
          weekNumber: values.weekNumber ?? null,
          done: values.done ?? false,
          archived: values.archived ?? false,
          createdAt: createdAt ?? Date.now(),
          updatedAt: updatedAt ?? Date.now(),
          deviceId: intent.client.deviceId,
          userId: null,
          deletedAt: values.deletedAt ?? null,
        })
      } else if (existing) {
        Object.assign(existing, values, { updatedAt: updatedAt ?? Date.now() })
      }

      return { ok: true, mutationId: intent.mutationId, todoId: intent.todoId }
    },
  }

  function requireSession() {
    if (!server.signedIn) throw new Response('Sign in first', { status: 401 })
  }

  return server
}

let sequence = 0

/** A todo as the server would return it. */
export function serverTodo(label: string, changes: Partial<Todo> = {}): Todo {
  sequence += 1
  return {
    id: crypto.randomUUID(),
    label,
    weekYear: null,
    weekNumber: null,
    done: false,
    archived: false,
    createdAt: sequence,
    updatedAt: sequence,
    deviceId: null,
    userId: null,
    deletedAt: null,
    ...changes,
  }
}
