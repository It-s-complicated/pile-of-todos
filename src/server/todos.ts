import 'server-only'

import { eq } from 'drizzle-orm'
import * as v from 'valibot'

import type { Todo } from '@/db/collections'
import {
  todoMutationIntentSchema,
  type AcceptedTodoMutation,
  type ParsedTodoMutationIntent,
} from '@/lib/todo-mutation-intent'

import type { Database } from './db/client'
import { appliedMutations, todos } from './db/schema'

export type TodoMutationErrorCode = 'invalid' | 'not-found'

export class TodoMutationError extends Error {
  readonly code: TodoMutationErrorCode

  constructor(code: TodoMutationErrorCode, message: string) {
    super(message)
    this.name = 'TodoMutationError'
    this.code = code
  }
}

function invalid(message: string): never {
  throw new TodoMutationError('invalid', message)
}

/** All todos, including soft-deleted rows; views filter them on the client. */
export function listTodos(db: Database): Todo[] {
  return db
    .select()
    .from(todos)
    .all()
    .map((row) => ({ ...row, userId: null }))
}

/** Single-todo MCP responses include soft-deleted rows too. */
export function getTodoById(db: Database, id: string): Todo | undefined {
  const row = db.select().from(todos).where(eq(todos.id, id)).get()
  return row && { ...row, userId: null }
}

function parseIntent(input: unknown): ParsedTodoMutationIntent {
  const result = v.safeParse(todoMutationIntentSchema, input)

  if (!result.success) {
    invalid(result.issues[0]?.message ?? 'Invalid todo mutation intent')
  }

  return result.output
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0]

function applyParsedIntent(db: Database | Transaction, intent: ParsedTodoMutationIntent) {
  const { kind, todoId, values } = intent
  const deviceId = intent.client.deviceId?.trim() || null

  if (kind === 'create') {
    if (values.label === undefined) invalid('create intent requires a non-empty label')
    if (values.done === undefined || values.archived === undefined) {
      invalid('create intent requires done and archived flags')
    }
    if (values.createdAt == null || values.updatedAt == null) {
      invalid('create intent requires createdAt and updatedAt')
    }

    db.insert(todos)
      .values({
        id: todoId,
        label: values.label,
        weekYear: values.weekYear ?? null,
        weekNumber: values.weekNumber ?? null,
        done: values.done,
        archived: values.archived,
        createdAt: values.createdAt,
        updatedAt: values.updatedAt,
        deletedAt: values.deletedAt ?? null,
        deviceId,
      })
      .run()
    return
  }

  if (values.updatedAt == null) invalid('update and delete intents require updatedAt')

  const changes: Partial<typeof todos.$inferInsert> =
    kind === 'delete'
      ? { deletedAt: values.deletedAt ?? invalid('delete intent requires deletedAt') }
      : {
          ...(values.label !== undefined && { label: values.label }),
          ...(values.weekYear !== undefined && { weekYear: values.weekYear }),
          ...(values.weekNumber !== undefined && { weekNumber: values.weekNumber }),
          ...(values.done !== undefined && { done: values.done }),
          ...(values.archived !== undefined && { archived: values.archived }),
          ...(values.deletedAt !== undefined && { deletedAt: values.deletedAt }),
        }

  const result = db
    .update(todos)
    .set({ ...changes, updatedAt: values.updatedAt, ...(deviceId && { deviceId }) })
    .where(eq(todos.id, todoId))
    .run()

  if (result.changes === 0) {
    throw new TodoMutationError('not-found', `todo ${todoId} was not found`)
  }
}

/**
 * Applies a browser or MCP mutation exactly once. The mutation ID is
 * recorded in the same transaction as the change, so a retry after a lost
 * response returns the original result instead of applying twice.
 */
export function applyTodoMutation(db: Database, input: unknown): AcceptedTodoMutation {
  const intent = parseIntent(input)

  return db.transaction((tx) => {
    const existing = tx
      .select()
      .from(appliedMutations)
      .where(eq(appliedMutations.mutationId, intent.mutationId))
      .get()

    if (existing) {
      return { mutationId: existing.mutationId, todoId: existing.todoId }
    }

    applyParsedIntent(tx, intent)

    tx.insert(appliedMutations)
      .values({ mutationId: intent.mutationId, todoId: intent.todoId, appliedAt: Date.now() })
      .run()

    return { mutationId: intent.mutationId, todoId: intent.todoId }
  })
}
