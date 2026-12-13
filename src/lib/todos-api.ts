// The browser's view of the server: server functions ('use server'). On the
// server they are plain calls; in the browser the compiler turns each into a
// same-origin request to /_server.
import { GET } from '@solidjs/web/server-functions'

import type { Todo } from '@/db/collections'

import { getDatabase } from '../server/db/client'
import { emitTodosChanged } from '../server/events'
import { requireSession } from '../server/session'
import { applyTodoMutation, listTodos, TodoMutationError } from '../server/todos'
import type { TodoMutationIntent, TodoMutationResult } from './todo-mutation-intent'

// Both throw a 401 `Response` without a session; the browser sees it as the
// thrown value (see `isUnauthorized`).

/** Every todo, including soft-deleted ones. A GET, so it is never a mutation. */
export const fetchTodos = GET(async (): Promise<Todo[]> => {
  'use server'
  requireSession()
  return listTodos(getDatabase())
})

/** Applies one queued mutation. Safe to resend: the server applies a mutation ID once. */
export async function sendTodoMutation(intent: TodoMutationIntent): Promise<TodoMutationResult> {
  'use server'
  requireSession()
  try {
    const accepted = applyTodoMutation(getDatabase(), intent)
    // Other tabs and devices refetch. A replayed mutation emits again, harmlessly.
    emitTodosChanged()
    return { ok: true, ...accepted }
  } catch (error) {
    if (error instanceof TodoMutationError) {
      return { ok: false, code: error.code, message: error.message }
    }

    throw error
  }
}
