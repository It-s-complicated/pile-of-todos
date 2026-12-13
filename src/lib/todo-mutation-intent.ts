import * as v from 'valibot'

/** Upper bound shared with the client todo schema (year 9999). */
export const MAX_TIMESTAMP_MS = 253_402_300_799_999

const epochMilliseconds = v.pipe(
  v.number(),
  v.safeInteger('Timestamp must be epoch milliseconds'),
  v.minValue(0, 'Timestamp cannot be negative'),
  v.maxValue(MAX_TIMESTAMP_MS, 'Timestamp is out of range'),
)

const label = v.pipe(
  v.string(),
  v.trim(),
  v.minLength(1, 'label must contain 1 to 500 characters'),
  v.maxLength(500, 'label must contain 1 to 500 characters'),
)

const mutationValues = v.pipe(
  v.object({
    archived: v.optional(v.boolean()),
    createdAt: v.optional(v.nullable(epochMilliseconds)),
    deletedAt: v.optional(v.nullable(epochMilliseconds)),
    done: v.optional(v.boolean()),
    label: v.optional(label),
    updatedAt: v.optional(v.nullable(epochMilliseconds)),
    weekNumber: v.optional(
      v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(53))),
    ),
    weekYear: v.optional(
      v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(9999))),
    ),
  }),
  v.check(
    ({ weekNumber, weekYear }) =>
      weekNumber === undefined
        ? weekYear === undefined
        : weekYear !== undefined && (weekNumber === null) === (weekYear === null),
    'weekYear and weekNumber must be set together',
  ),
)

/** The intent the browser queues and the server applies, unchanged from the Supabase RPC. */
export const todoMutationIntentSchema = v.object({
  client: v.object({
    deviceId: v.nullable(v.string()),
  }),
  kind: v.picklist(['create', 'update', 'delete']),
  mutationId: v.pipe(v.string(), v.trim(), v.nonEmpty('mutationId is required')),
  todoId: v.pipe(v.string(), v.uuid('todoId must be a UUID')),
  values: mutationValues,
})

export type TodoMutationIntent = v.InferInput<typeof todoMutationIntentSchema>
export type ParsedTodoMutationIntent = v.InferOutput<typeof todoMutationIntentSchema>

export type AcceptedTodoMutation = {
  mutationId: string
  todoId: string
}

/** Why the server refused a mutation. Retrying the same intent won't help. */
export type TodoMutationRejection = 'invalid' | 'not-found'

/**
 * What `sendTodoMutation` returns. Refusals come back as values so the client
 * can tell them apart from transport failures, which throw and are retried.
 */
export type TodoMutationResult =
  | ({ ok: true } & AcceptedTodoMutation)
  | { ok: false; code: TodoMutationRejection; message: string }
