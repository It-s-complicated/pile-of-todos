import { assert, test } from 'vite-plus/test'

import type { Todo } from '@/db/collections'

import { createOfflineTodoMutationQueue } from './offline-todo-mutation-queue.ts'
import { createMemoryStorage } from '@/test/memory-storage'

const queuedTodo: Todo = {
  id: '11111111-1111-4111-8111-111111111111',
  label: 'Queued todo',
  weekYear: 2026,
  weekNumber: 12,
  done: false,
  archived: false,
  createdAt: 10,
  updatedAt: 10,
  deviceId: 'device-1',
  userId: 'user-a',
  deletedAt: null,
}

test('removing mutations only affects matching IDs in the selected partition', () => {
  const queue = createOfflineTodoMutationQueue({ storage: createMemoryStorage() })

  function save(partitionKey: string, mutationId: string) {
    queue.save({
      acceptedAt: null,
      partitionKey,
      mutation: {
        kind: 'update',
        mutationId,
        optimisticTodo: queuedTodo,
        todoId: queuedTodo.id,
        updates: { label: queuedTodo.label, updatedAt: 10 },
      },
      queuedAt: 10,
      state: 'queued',
      updatedAt: 10,
    })
  }

  save('local', 'mutation-a')
  save('local', 'mutation-b')
  save('local', 'mutation-c')
  save('other', 'mutation-a')
  queue.remove('local', ['mutation-a', 'mutation-b'])

  assert.deepEqual(
    queue.list('local').map((item) => item.mutation.mutationId),
    ['mutation-c'],
  )
  assert.equal(queue.list('other')[0]?.mutation.mutationId, 'mutation-a')
})

test('createOfflineTodoMutationQueue replaces an existing queued mutation with the same mutation id', () => {
  const queue = createOfflineTodoMutationQueue({ storage: createMemoryStorage() })
  const partitionKey = 'local'

  queue.save({
    acceptedAt: null,
    partitionKey,
    mutation: {
      kind: 'update',
      mutationId: 'mutation-a',
      optimisticTodo: queuedTodo,
      todoId: queuedTodo.id,
      updates: {
        label: queuedTodo.label,
        updatedAt: 10,
      },
    },
    queuedAt: 10,
    state: 'queued',
    updatedAt: 10,
  })
  queue.save({
    acceptedAt: 20,
    partitionKey,
    mutation: {
      kind: 'update',
      mutationId: 'mutation-a',
      optimisticTodo: {
        ...queuedTodo,
        label: 'Updated queued todo',
        updatedAt: 20,
      },
      todoId: queuedTodo.id,
      updates: {
        label: 'Updated queued todo',
        updatedAt: 20,
      },
    },
    queuedAt: 10,
    state: 'accepted',
    updatedAt: 20,
  })

  const [entry] = queue.list(partitionKey)

  assert.equal(entry?.mutation.optimisticTodo.label, 'Updated queued todo')
  assert.equal(entry?.state, 'accepted')
  assert.equal(queue.list(partitionKey).length, 1)
})
