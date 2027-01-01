import * as v from 'valibot'

import { todoSchema, type Todo } from '@/db/collections'

const STORAGE_KEY = 'ai-todo-app-offline-todo-mutations'

export type TodoMutationQueueState = 'accepted' | 'queued'

/** Fields an update changes; `updatedAt` is always set. */
export type TodoMutationValues = {
  archived?: boolean
  createdAt?: number
  deletedAt?: number | null
  done?: boolean
  label?: string
  updatedAt: number
  weekNumber?: number | null
  weekYear?: number | null
}

type TodoCreateMutation = {
  kind: 'create'
  mutationId: string
  optimisticTodo: Todo
  todoId: string
  values: {
    archived: boolean
    createdAt: number
    deletedAt: number | null
    done: boolean
    label: string
    updatedAt: number
    weekNumber: number | null
    weekYear: number | null
  }
}

type TodoUpdateMutation = {
  kind: 'update'
  mutationId: string
  optimisticTodo: Todo
  todoId: string
  updates: TodoMutationValues
}

type TodoDeleteMutation = {
  kind: 'delete'
  mutationId: string
  optimisticTodo: Todo
  todoId: string
  updates: {
    deletedAt: number
    updatedAt: number
  }
}

export type QueuedTodoMutation = TodoCreateMutation | TodoDeleteMutation | TodoUpdateMutation

export type QueuedTodoMutationEntry = {
  acceptedAt: number | null
  partitionKey: string
  mutation: QueuedTodoMutation
  queuedAt: number
  state: TodoMutationQueueState
  updatedAt: number
}

type OfflineTodoMutationQueueOptions = {
  storage?: Storage | null
}

const nonEmptyStringSchema = v.pipe(
  v.string(),
  v.check((value) => value.trim().length > 0),
)
const storedNumberSchema = v.pipe(
  v.number(),
  v.check((value) => !Number.isNaN(value)),
)
const nullableNumberSchema = v.nullable(storedNumberSchema)
const optionalNullableNumberSchema = v.optional(nullableNumberSchema, null)

const createMutationValuesSchema = v.object({
  archived: v.boolean(),
  createdAt: storedNumberSchema,
  deletedAt: nullableNumberSchema,
  done: v.boolean(),
  label: nonEmptyStringSchema,
  updatedAt: storedNumberSchema,
  weekNumber: optionalNullableNumberSchema,
  weekYear: optionalNullableNumberSchema,
})

const updateMutationValuesSchema = v.object({
  archived: v.optional(v.boolean()),
  createdAt: v.optional(storedNumberSchema),
  deletedAt: v.optional(nullableNumberSchema),
  done: v.optional(v.boolean()),
  label: v.optional(nonEmptyStringSchema),
  updatedAt: storedNumberSchema,
  weekNumber: v.optional(nullableNumberSchema),
  weekYear: v.optional(nullableNumberSchema),
})

const deleteMutationValuesSchema = v.object({
  deletedAt: storedNumberSchema,
  updatedAt: storedNumberSchema,
})

const queuedTodoMutationSchema = v.variant('kind', [
  v.object({
    kind: v.literal('create'),
    mutationId: nonEmptyStringSchema,
    optimisticTodo: todoSchema,
    todoId: nonEmptyStringSchema,
    values: createMutationValuesSchema,
  }),
  v.object({
    kind: v.literal('delete'),
    mutationId: nonEmptyStringSchema,
    optimisticTodo: todoSchema,
    todoId: nonEmptyStringSchema,
    updates: deleteMutationValuesSchema,
  }),
  v.object({
    kind: v.literal('update'),
    mutationId: nonEmptyStringSchema,
    optimisticTodo: todoSchema,
    todoId: nonEmptyStringSchema,
    updates: updateMutationValuesSchema,
  }),
])

const queuedTodoMutationEntrySchema = v.object({
  acceptedAt: optionalNullableNumberSchema,
  partitionKey: nonEmptyStringSchema,
  mutation: queuedTodoMutationSchema,
  queuedAt: storedNumberSchema,
  state: v.picklist(['accepted', 'queued']),
  updatedAt: storedNumberSchema,
})

const queuedTodoMutationEntriesSchema = v.array(queuedTodoMutationEntrySchema)

function getBrowserStorage() {
  return typeof window === 'undefined' ? null : window.localStorage
}

function parseSchema<TSchema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  schema: TSchema,
  input: unknown,
  message: string,
): v.InferOutput<TSchema> {
  const result = v.safeParse(schema, input)

  if (!result.success) {
    throw new Error(message)
  }

  return result.output
}

function parseStoredEntries(input: unknown): QueuedTodoMutationEntry[] {
  if (input === null || input === undefined || input === '') {
    return []
  }

  if (typeof input !== 'string') {
    throw new Error('Offline todo mutation queue storage is invalid')
  }

  const parsed = JSON.parse(input) as unknown

  return parseSchema(
    queuedTodoMutationEntriesSchema,
    parsed,
    'Offline todo mutation queue storage must contain valid entries',
  ) as QueuedTodoMutationEntry[]
}

function sortEntries(entries: QueuedTodoMutationEntry[]) {
  return entries.toSorted((left, right) => {
    if (left.queuedAt !== right.queuedAt) {
      return left.queuedAt - right.queuedAt
    }

    return left.updatedAt - right.updatedAt
  })
}

function isSameEntry(
  left: Pick<QueuedTodoMutationEntry, 'partitionKey' | 'mutation'>,
  right: Pick<QueuedTodoMutationEntry, 'partitionKey' | 'mutation'>,
) {
  return (
    left.partitionKey === right.partitionKey &&
    left.mutation.mutationId === right.mutation.mutationId
  )
}

export type OfflineTodoMutationQueue = ReturnType<typeof createOfflineTodoMutationQueue>

export function createOfflineTodoMutationQueue(options: OfflineTodoMutationQueueOptions = {}) {
  const storage = options.storage === undefined ? getBrowserStorage() : options.storage

  function readAll() {
    return parseStoredEntries(storage?.getItem(STORAGE_KEY) ?? null)
  }

  function writeAll(entries: QueuedTodoMutationEntry[]) {
    const sorted = sortEntries(entries)
    storage?.setItem(STORAGE_KEY, JSON.stringify(sorted))
    return sorted
  }

  function entriesForPartition(entries: QueuedTodoMutationEntry[], partitionKey: string) {
    return entries.filter((entry) => entry.partitionKey === partitionKey)
  }

  return {
    list(partitionKey: string) {
      return sortEntries(entriesForPartition(readAll(), partitionKey))
    },
    remove(partitionKey: string, mutationIds: readonly string[]) {
      const ids = new Set(mutationIds)
      const sorted = writeAll(
        readAll().filter(
          (entry) => entry.partitionKey !== partitionKey || !ids.has(entry.mutation.mutationId),
        ),
      )
      return entriesForPartition(sorted, partitionKey)
    },
    save(entry: QueuedTodoMutationEntry) {
      const nextEntries = readAll().filter((candidate) => !isSameEntry(candidate, entry))

      nextEntries.push(entry)
      return entriesForPartition(writeAll(nextEntries), entry.partitionKey)
    },
  }
}
