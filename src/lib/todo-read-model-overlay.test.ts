import { assert, test } from 'vite-plus/test'

import type { Todo } from '@/db/collections'
import type { QueuedTodoMutationEntry } from '@/lib/offline-todo-mutation-queue'

import { mergeTodoReadModel } from './todo-read-model-overlay.ts'

const confirmedTodo: Todo = {
  id: '11111111-1111-4111-8111-111111111111',
  label: 'Confirmed todo',
  weekYear: 2026,
  weekNumber: 12,
  done: false,
  archived: false,
  createdAt: 10,
  updatedAt: 20,
  deviceId: 'device-1',
  userId: 'user-a',
  deletedAt: null,
}

test('mergeTodoReadModel overlays pending updates on top of confirmed rows', () => {
  const merged = mergeTodoReadModel([confirmedTodo], [
    {
      acceptedAt: null,
      partitionKey: 'user:user-a',
      mutation: {
        kind: 'update',
        mutationId: 'mutation-update',
        optimisticTodo: {
          ...confirmedTodo,
          done: true,
          updatedAt: 30,
        },
        todoId: confirmedTodo.id,
        updates: {
          done: true,
          updatedAt: 30,
        },
      },
      queuedAt: 30,
      state: 'queued',
      updatedAt: 30,
    },
  ] satisfies QueuedTodoMutationEntry[])

  assert.equal(merged[0]?.done, true)
  assert.equal(merged[0]?.updatedAt, 30)
})

test('mergeTodoReadModel keeps optimistic creates visible until snapshot confirmation', () => {
  const createdTodo: Todo = {
    ...confirmedTodo,
    id: '22222222-2222-4222-8222-222222222222',
    label: 'Created offline',
  }

  const merged = mergeTodoReadModel([], [
    {
      acceptedAt: null,
      partitionKey: 'user:user-a',
      mutation: {
        kind: 'create',
        mutationId: 'mutation-create',
        optimisticTodo: createdTodo,
        todoId: createdTodo.id,
        values: {
          archived: false,
          createdAt: createdTodo.createdAt,
          deletedAt: null,
          done: false,
          label: createdTodo.label,
          updatedAt: createdTodo.updatedAt,
          weekNumber: createdTodo.weekNumber,
          weekYear: createdTodo.weekYear,
        },
      },
      queuedAt: 10,
      state: 'accepted',
      updatedAt: 10,
    },
  ] satisfies QueuedTodoMutationEntry[])

  assert.equal(merged.length, 1)
  assert.equal(merged[0]?.id, createdTodo.id)
})

test('mergeTodoReadModel lets pending deletes win locally until confirmation', () => {
  const deletedAt = 55
  const merged = mergeTodoReadModel([confirmedTodo], [
    {
      acceptedAt: null,
      partitionKey: 'user:user-a',
      mutation: {
        kind: 'delete',
        mutationId: 'mutation-delete',
        optimisticTodo: {
          ...confirmedTodo,
          deletedAt,
          updatedAt: deletedAt,
        },
        todoId: confirmedTodo.id,
        updates: {
          deletedAt,
          updatedAt: deletedAt,
        },
      },
      queuedAt: deletedAt,
      state: 'queued',
      updatedAt: deletedAt,
    },
  ] satisfies QueuedTodoMutationEntry[])

  assert.equal(merged[0]?.deletedAt, deletedAt)
})

test('mergeTodoReadModel reuses unchanged todo references from the previous read model', () => {
  const secondTodo: Todo = {
    ...confirmedTodo,
    id: '33333333-3333-4333-8333-333333333333',
    label: 'Unchanged todo',
  }

  const initial = mergeTodoReadModel([confirmedTodo, secondTodo], [])
  const identical = mergeTodoReadModel([{ ...confirmedTodo }, { ...secondTodo }], [], initial)

  assert.equal(identical, initial)

  const partialUpdate = mergeTodoReadModel(
    [{ ...confirmedTodo, done: true, updatedAt: 40 }, { ...secondTodo }],
    [],
    initial,
  )

  assert.notEqual(partialUpdate, initial)
  assert.notEqual(partialUpdate[0], initial[0])
  assert.equal(partialUpdate[0]?.done, true)
  assert.equal(partialUpdate[1], initial[1])
})
