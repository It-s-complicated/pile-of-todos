import { beforeEach, describe, expect, it } from 'vite-plus/test'

import type { TodoMutationIntent } from '@/lib/todo-mutation-intent'

import { openDatabase, type Database } from './db/client'
import { applyTodoMutation, listTodos, type TodoMutationError } from './todos'

const todoId = '6f1c2b8e-4d3a-4f5e-9a7b-1c2d3e4f5a6b'
const createdAt = 1_795_000_000_000

function createIntent(overrides: Partial<TodoMutationIntent> = {}): TodoMutationIntent {
  return {
    client: { deviceId: 'device-a' },
    kind: 'create',
    mutationId: 'mutation-create',
    todoId,
    values: {
      label: '  Buy oat milk  ',
      weekYear: 2026,
      weekNumber: 47,
      done: false,
      archived: false,
      createdAt,
      updatedAt: createdAt,
    },
    ...overrides,
  }
}

function expectMutationError(run: () => unknown, code: TodoMutationError['code']) {
  expect(run).toThrow(
    expect.objectContaining({ name: 'TodoMutationError', code }) as TodoMutationError,
  )
}

let db: Database

beforeEach(() => {
  db = openDatabase(':memory:')
})

describe('applyTodoMutation', () => {
  it('creates a todo with a trimmed label', () => {
    expect(applyTodoMutation(db, createIntent())).toEqual({
      mutationId: 'mutation-create',
      todoId,
    })

    expect(listTodos(db)).toEqual([
      {
        id: todoId,
        label: 'Buy oat milk',
        weekYear: 2026,
        weekNumber: 47,
        done: false,
        archived: false,
        createdAt,
        updatedAt: createdAt,
        deletedAt: null,
        deviceId: 'device-a',
        userId: null,
      },
    ])
  })

  it('applies a replayed mutation only once', () => {
    applyTodoMutation(db, createIntent())
    applyTodoMutation(
      db,
      createIntent({
        kind: 'update',
        mutationId: 'mutation-toggle',
        values: { done: true, updatedAt: createdAt + 1 },
      }),
    )
    // A later edit, then a retry of the toggle (its response was lost).
    applyTodoMutation(
      db,
      createIntent({
        kind: 'update',
        mutationId: 'mutation-undo',
        values: { done: false, updatedAt: createdAt + 2 },
      }),
    )
    const replay = applyTodoMutation(
      db,
      createIntent({
        kind: 'update',
        mutationId: 'mutation-toggle',
        values: { done: true, updatedAt: createdAt + 1 },
      }),
    )

    expect(replay).toEqual({ mutationId: 'mutation-toggle', todoId })
    expect(listTodos(db)[0]).toMatchObject({ done: false, updatedAt: createdAt + 2 })
  })

  it('updates only the fields the intent names', () => {
    applyTodoMutation(db, createIntent())
    applyTodoMutation(
      db,
      createIntent({
        client: { deviceId: 'device-b' },
        kind: 'update',
        mutationId: 'mutation-move',
        values: { weekYear: null, weekNumber: null, updatedAt: createdAt + 5 },
      }),
    )

    expect(listTodos(db)[0]).toMatchObject({
      label: 'Buy oat milk',
      weekYear: null,
      weekNumber: null,
      done: false,
      updatedAt: createdAt + 5,
      deviceId: 'device-b',
    })
  })

  it('soft-deletes a todo', () => {
    applyTodoMutation(db, createIntent())
    applyTodoMutation(
      db,
      createIntent({
        kind: 'delete',
        mutationId: 'mutation-delete',
        values: { deletedAt: createdAt + 9, updatedAt: createdAt + 9 },
      }),
    )

    expect(listTodos(db)[0]).toMatchObject({ deletedAt: createdAt + 9 })
  })

  it('rejects an update for an unknown todo and records nothing', () => {
    expectMutationError(
      () =>
        applyTodoMutation(
          db,
          createIntent({
            kind: 'update',
            mutationId: 'mutation-missing',
            values: { done: true, updatedAt: createdAt },
          }),
        ),
      'not-found',
    )

    // The failed mutation is not marked as applied, so a retry after the
    // create lands still works.
    applyTodoMutation(db, createIntent())
    applyTodoMutation(
      db,
      createIntent({
        kind: 'update',
        mutationId: 'mutation-missing',
        values: { done: true, updatedAt: createdAt + 1 },
      }),
    )
    expect(listTodos(db)[0]).toMatchObject({ done: true })
  })

  it.each([
    ['a blank label', createIntent({ values: { ...createIntent().values, label: '   ' } })],
    [
      'a label over 500 characters',
      createIntent({ values: { ...createIntent().values, label: 'x'.repeat(501) } }),
    ],
    ['a todo ID that is not a UUID', createIntent({ todoId: 'not-a-uuid' })],
    [
      'a fractional timestamp',
      createIntent({ values: { ...createIntent().values, createdAt: 1.5 } }),
    ],
    [
      'a create without flags',
      createIntent({ values: { label: 'x', createdAt, updatedAt: createdAt } }),
    ],
    ['an update without updatedAt', createIntent({ kind: 'update', values: { done: true } })],
    [
      'a delete without deletedAt',
      createIntent({ kind: 'delete', values: { updatedAt: createdAt } }),
    ],
    [
      'a week without a year',
      createIntent({ values: { ...createIntent().values, weekYear: undefined } }),
    ],
    [
      'a year without a week',
      createIntent({ values: { ...createIntent().values, weekNumber: null } }),
    ],
    ['week 54', createIntent({ values: { ...createIntent().values, weekNumber: 54 } })],
    ['an unknown kind', { ...createIntent(), kind: 'archive' }],
  ])('rejects %s', (_name, intent) => {
    expectMutationError(() => applyTodoMutation(db, intent), 'invalid')
    expect(listTodos(db)).toEqual([])
  })

  it('rejects a second create for the same todo', () => {
    applyTodoMutation(db, createIntent())

    expect(() => applyTodoMutation(db, createIntent({ mutationId: 'mutation-again' }))).toThrow(
      /Failed query: insert into "todos"/,
    )
    expect(listTodos(db)).toHaveLength(1)
  })
})
