import 'server-only'

import { randomUUID } from 'node:crypto'
import {
  createMcpHandler,
  McpServer,
  requireScopes,
  type AuthInfo,
  type McpHttpHandler,
  type ScopeChallengeHandler,
  type ServerContext,
} from '@modelcontextprotocol/server'
import { toStandardJsonSchema } from '@valibot/to-json-schema'
import * as v from 'valibot'

import type { Todo } from '@/db/collections'
import { findView, getSchedule } from '@/lib/views'
import {
  addWeeks,
  getCurrentWeek,
  parseWeekKey,
  todoWeek,
  weekFields,
  weekKey,
  type Week,
} from '@/lib/weeks'

import { getDatabase, type Database } from './db/client'
import { emitTodosChanged } from './events'
import { MCP_READ_SCOPE, MCP_WRITE_SCOPE } from './mcp-auth'
import { applyTodoMutation, listTodos, TodoMutationError } from './todos'

const LANE_VALUES = [
  'backlog',
  'current',
  'future',
  'unfinished',
  'finished',
  'archived',
  'all',
] as const
type Lane = (typeof LANE_VALUES)[number]

const MAX_MCP_LABEL_LENGTH = 250

const weekStringSchema = v.pipe(
  v.string(),
  v.regex(/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/, 'Week must use ISO format YYYY-Www (e.g. 2026-W50)'),
)

const todoIdSchema = v.pipe(v.string(), v.uuid('todoId must be a valid UUID'))

const labelSchema = v.pipe(
  v.string(),
  v.minLength(1, `label must contain 1 to ${MAX_MCP_LABEL_LENGTH} characters`),
  v.maxLength(
    MAX_MCP_LABEL_LENGTH,
    `label must be at most ${MAX_MCP_LABEL_LENGTH} characters. Keep each todo a short, plain-text actionable task.`,
  ),
)

const listTodosInput = toStandardJsonSchema(
  v.object({
    lane: v.optional(
      v.pipe(
        v.picklist(LANE_VALUES),
        v.description(
          'Filter by planning lane: backlog (unscheduled), current (this week), future (later weeks), unfinished (past-week open), finished (done, unarchived), archived, or all (default: all).',
        ),
      ),
    ),
    week: v.optional(
      v.pipe(
        weekStringSchema,
        v.description('Optional ISO week filter in YYYY-Www format (e.g. 2026-W50).'),
      ),
    ),
    query: v.optional(
      v.pipe(v.string(), v.description('Optional case-insensitive substring match on label.')),
    ),
    includeDeleted: v.optional(
      v.pipe(
        v.boolean(),
        v.description('Include soft-deleted todos when lane is "all" (default: false).'),
      ),
    ),
  }),
)

const getTodoInput = toStandardJsonSchema(
  v.object({
    id: v.pipe(todoIdSchema, v.description('UUID of the todo to fetch.')),
  }),
)

const createTodoInput = toStandardJsonSchema(
  v.object({
    label: v.pipe(
      labelSchema,
      v.description(
        `Concise plain-text task description, no Markdown or bullet lists (1-${MAX_MCP_LABEL_LENGTH} characters).`,
      ),
    ),
    week: v.optional(
      v.nullable(
        v.pipe(
          weekStringSchema,
          v.description(
            'Target ISO week in YYYY-Www format (check currentWeek from list_todos), or null/omitted for backlog (default).',
          ),
        ),
      ),
    ),
    idempotencyKey: v.optional(
      v.pipe(
        v.string(),
        v.minLength(1),
        v.maxLength(200),
        v.description(
          'Optional idempotency key chosen before the first attempt and reused unchanged on retries so lost responses do not create duplicate todos.',
        ),
      ),
    ),
  }),
)

const updateTodoInput = toStandardJsonSchema(
  v.object({
    id: v.pipe(todoIdSchema, v.description('UUID of the todo to update.')),
    label: v.optional(
      v.pipe(
        labelSchema,
        v.description(
          `Updated concise plain-text task description, no Markdown or bullet lists (1-${MAX_MCP_LABEL_LENGTH} characters).`,
        ),
      ),
    ),
    week: v.optional(
      v.nullable(
        v.pipe(
          weekStringSchema,
          v.description(
            'Target ISO week in YYYY-Www format (e.g. reschedule an unfinished task to currentWeek or a future week), or null to move to backlog.',
          ),
        ),
      ),
    ),
    done: v.optional(v.pipe(v.boolean(), v.description('Mark the todo done or not done.'))),
    archived: v.optional(v.pipe(v.boolean(), v.description('Archive or unarchive the todo.'))),
  }),
)

const softDeleteTodoInput = toStandardJsonSchema(
  v.object({
    id: v.pipe(todoIdSchema, v.description('UUID of the todo to soft-delete (reversible).')),
  }),
)

const restoreTodoInput = toStandardJsonSchema(
  v.object({
    id: v.pipe(todoIdSchema, v.description('UUID of the todo to restore.')),
    unarchive: v.optional(
      v.pipe(
        v.boolean(),
        v.description('Also clear archived=false if the todo is archived (default: false).'),
      ),
    ),
  }),
)

type SerializedTodo = {
  id: string
  label: string
  week: string | null
  schedule: ReturnType<typeof getSchedule>
  done: boolean
  archived: boolean
  deleted: boolean
  createdAt: string
  updatedAt: string
  deletedAt: string | null
}

function serializeTodo(todo: Todo, currentWeek: Week): SerializedTodo {
  const week = todoWeek(todo)
  return {
    id: todo.id,
    label: todo.label,
    week: week ? weekKey(week) : null,
    schedule: getSchedule(week, currentWeek),
    done: todo.done,
    archived: todo.archived,
    deleted: todo.deletedAt !== null,
    createdAt: new Date(todo.createdAt).toISOString(),
    updatedAt: new Date(todo.updatedAt).toISOString(),
    deletedAt: todo.deletedAt === null ? null : new Date(todo.deletedAt).toISOString(),
  }
}

const requireReadScope: ScopeChallengeHandler = requireScopes(MCP_READ_SCOPE)

const requireWriteScope: ScopeChallengeHandler = ({ authInfo }) => {
  if (authInfo === undefined || authInfo.scopes.includes(MCP_WRITE_SCOPE)) {
    return undefined
  }
  const scopes: readonly [string, ...string[]] = authInfo.scopes.includes(MCP_READ_SCOPE)
    ? [MCP_READ_SCOPE, MCP_WRITE_SCOPE]
    : [MCP_WRITE_SCOPE]
  return {
    scopes,
    errorDescription: `Write access requires ${MCP_WRITE_SCOPE}`,
  }
}

function assertScope(ctx: ServerContext, requiredScope: string): string | null {
  const authInfo = ctx.http?.authInfo
  if (!authInfo || authInfo.scopes.includes(requiredScope)) return null
  return `Insufficient scope: requires ${requiredScope}`
}

function mcpDeviceId(authInfo: AuthInfo | undefined): string {
  const clientId = authInfo?.clientId?.trim() || 'unknown'
  return `mcp:${clientId}`
}

function jsonTextResult(payload: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
  }
}

function errorResult(message: string) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  }
}

function parseWeekInput(raw: string | null | undefined): Week | null | 'invalid' {
  if (raw === undefined || raw === null) return null
  const parsed = parseWeekKey(raw)
  if (!parsed || parsed.week < 1 || parsed.week > 53) return 'invalid'
  // Verify the week actually exists in that ISO week-year (e.g. reject 2025-W53).
  const roundTripped = addWeeks(parsed, 0)
  if (roundTripped.year !== parsed.year || roundTripped.week !== parsed.week) {
    return 'invalid'
  }
  return parsed
}

export type TodoMcpDependencies = {
  getDb?: () => Database
  getCurrentWeek?: () => Week
  onMutated?: () => void
  now?: () => number
}

/**
 * Constructs a fresh stateless MCP server exposing Pile of Todos' read and
 * reversible write tools.
 */
export function createTodosMcpServer(deps: TodoMcpDependencies = {}): McpServer {
  const resolveDb = deps.getDb ?? getDatabase
  const resolveCurrentWeek = deps.getCurrentWeek ?? getCurrentWeek
  const notifyMutated = deps.onMutated ?? emitTodosChanged
  const now = deps.now ?? Date.now

  const server = new McpServer(
    { name: 'pile-of-todos', version: '1.0.0' },
    {
      instructions: `Single-user weekly todo planner. Each todo label is plain text (never Markdown or bullet lists), rendered as a single scannable task item: write one concrete, actionable task per todo (keep it short, hard limit ${MAX_MCP_LABEL_LENGTH} characters). Planning lanes: backlog (week: null, default for new captures unless a week is specified), current (this week's real commitments—only schedule here when asked), future (later ISO weeks), unfinished (past-week incomplete tasks needing triage via update_todo), finished (done: true, unarchived), and archived (archived: true, hidden from active lanes). Every response includes currentWeek in ISO YYYY-Www format (Monday–Sunday); call list_todos first to get currentWeek or check for existing todos before creating one, and choose an idempotencyKey before the first create_todo call and reuse it unchanged on retries. Lifecycle: mark completed work done: true, clear closed work with archived: true, and reserve soft_delete_todo for mistakes or unwanted tasks (reversible via restore_todo).`,
    },
  )

  server.registerTool(
    'list_todos',
    {
      title: 'List todos',
      description:
        'List todos filtered by planning lane (backlog, current, future, unfinished, finished, archived, or all), optional ISO week, and optional label search query.',
      inputSchema: listTodosInput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: requireReadScope,
    },
    async (args, ctx) => {
      const denied = assertScope(ctx, MCP_READ_SCOPE)
      if (denied) return errorResult(denied)

      const currentWeek = resolveCurrentWeek()
      const lane: Lane = args.lane ?? 'all'
      const includeDeleted = args.includeDeleted === true && lane === 'all'
      const normalizedQuery = args.query?.trim().toLowerCase() ?? ''

      let items = listTodos(resolveDb())
      if (!includeDeleted) {
        items = items.filter((todo) => todo.deletedAt === null)
      }

      if (lane !== 'all') {
        const view = findView(`/${lane}`)
        if (view) {
          items = items.filter((todo) => view.includes(todo, currentWeek))
        }
      }

      if (args.week) {
        const target = parseWeekInput(args.week)
        if (target === 'invalid' || target === null) {
          return errorResult(`Invalid ISO week "${args.week}". Expected YYYY-Www (e.g. 2026-W50).`)
        }
        items = items.filter(
          (todo) => todo.weekYear === target.year && todo.weekNumber === target.week,
        )
      }

      if (normalizedQuery) {
        items = items.filter((todo) => todo.label.toLowerCase().includes(normalizedQuery))
      }

      items.sort((left, right) => left.createdAt - right.createdAt)

      return jsonTextResult({
        currentWeek: weekKey(currentWeek),
        lane,
        count: items.length,
        todos: items.map((todo) => serializeTodo(todo, currentWeek)),
      })
    },
  )

  server.registerTool(
    'get_todo',
    {
      title: 'Get todo',
      description: 'Fetch a single todo by its UUID.',
      inputSchema: getTodoInput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: requireReadScope,
    },
    async ({ id }, ctx) => {
      const denied = assertScope(ctx, MCP_READ_SCOPE)
      if (denied) return errorResult(denied)

      const currentWeek = resolveCurrentWeek()
      const todo = listTodos(resolveDb()).find((item) => item.id === id)
      if (!todo) {
        return errorResult(`Todo ${id} was not found.`)
      }
      return jsonTextResult({
        currentWeek: weekKey(currentWeek),
        todo: serializeTodo(todo, currentWeek),
      })
    },
  )

  server.registerTool(
    'create_todo',
    {
      title: 'Create todo',
      description:
        'Create a single plain-text todo in the backlog (default when week is omitted or null) or scheduled for a specific ISO week (YYYY-Www). Check list_todos first to get currentWeek or avoid duplicates.',
      inputSchema: createTodoInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      scopeChallenge: requireWriteScope,
    },
    async (args, ctx) => {
      const denied = assertScope(ctx, MCP_WRITE_SCOPE)
      if (denied) return errorResult(denied)

      const parsedWeek = parseWeekInput(args.week)
      if (parsedWeek === 'invalid') {
        return errorResult(`Invalid ISO week "${args.week}". Expected YYYY-Www (e.g. 2026-W50).`)
      }

      const db = resolveDb()
      const timestamp = now()
      const clientId = ctx.http?.authInfo?.clientId?.trim() || 'unknown'
      const idempotencyKey = args.idempotencyKey?.trim()
      const mutationId = idempotencyKey
        ? `mcp:${clientId}:${idempotencyKey}`
        : `mcp:${randomUUID()}`

      try {
        const accepted = applyTodoMutation(db, {
          client: { deviceId: mcpDeviceId(ctx.http?.authInfo) },
          kind: 'create',
          mutationId,
          todoId: randomUUID(),
          values: {
            label: args.label,
            ...weekFields(parsedWeek),
            done: false,
            archived: false,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
          },
        })
        notifyMutated()

        const currentWeek = resolveCurrentWeek()
        const created = listTodos(db).find((item) => item.id === accepted.todoId)
        return jsonTextResult({
          currentWeek: weekKey(currentWeek),
          todo: created ? serializeTodo(created, currentWeek) : { id: accepted.todoId },
        })
      } catch (error) {
        if (error instanceof TodoMutationError) {
          return errorResult(error.message)
        }
        throw error
      }
    },
  )

  server.registerTool(
    'update_todo',
    {
      title: 'Update todo',
      description:
        'Update label, target ISO week (reschedule to an ISO week or null for backlog), done flag, and/or archived flag on an existing todo.',
      inputSchema: updateTodoInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: requireWriteScope,
    },
    async (args, ctx) => {
      const denied = assertScope(ctx, MCP_WRITE_SCOPE)
      if (denied) return errorResult(denied)

      const hasChanges =
        args.label !== undefined ||
        args.week !== undefined ||
        args.done !== undefined ||
        args.archived !== undefined

      if (!hasChanges) {
        return errorResult('Provide at least one field to update: label, week, done, or archived.')
      }

      let weekPatch: ReturnType<typeof weekFields> | undefined
      if (args.week !== undefined) {
        const parsedWeek = parseWeekInput(args.week)
        if (parsedWeek === 'invalid') {
          return errorResult(`Invalid ISO week "${args.week}". Expected YYYY-Www (e.g. 2026-W50).`)
        }
        weekPatch = weekFields(parsedWeek)
      }

      const db = resolveDb()
      try {
        applyTodoMutation(db, {
          client: { deviceId: mcpDeviceId(ctx.http?.authInfo) },
          kind: 'update',
          mutationId: `mcp:${randomUUID()}`,
          todoId: args.id,
          values: {
            ...(args.label !== undefined && { label: args.label }),
            ...weekPatch,
            ...(args.done !== undefined && { done: args.done }),
            ...(args.archived !== undefined && { archived: args.archived }),
            updatedAt: now(),
          },
        })
        notifyMutated()

        const currentWeek = resolveCurrentWeek()
        const updated = listTodos(db).find((item) => item.id === args.id)
        return jsonTextResult({
          currentWeek: weekKey(currentWeek),
          todo: updated ? serializeTodo(updated, currentWeek) : { id: args.id },
        })
      } catch (error) {
        if (error instanceof TodoMutationError) {
          return errorResult(error.message)
        }
        throw error
      }
    },
  )

  server.registerTool(
    'soft_delete_todo',
    {
      title: 'Soft-delete todo',
      description:
        'Soft-delete a todo by setting deletedAt. Reversible at any time via restore_todo.',
      inputSchema: softDeleteTodoInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: requireWriteScope,
    },
    async ({ id }, ctx) => {
      const denied = assertScope(ctx, MCP_WRITE_SCOPE)
      if (denied) return errorResult(denied)

      const db = resolveDb()
      const timestamp = now()
      try {
        applyTodoMutation(db, {
          client: { deviceId: mcpDeviceId(ctx.http?.authInfo) },
          kind: 'delete',
          mutationId: `mcp:${randomUUID()}`,
          todoId: id,
          values: {
            deletedAt: timestamp,
            updatedAt: timestamp,
          },
        })
        notifyMutated()

        const currentWeek = resolveCurrentWeek()
        const deleted = listTodos(db).find((item) => item.id === id)
        return jsonTextResult({
          currentWeek: weekKey(currentWeek),
          todo: deleted ? serializeTodo(deleted, currentWeek) : { id },
        })
      } catch (error) {
        if (error instanceof TodoMutationError) {
          return errorResult(error.message)
        }
        throw error
      }
    },
  )

  server.registerTool(
    'restore_todo',
    {
      title: 'Restore todo',
      description: 'Restore a soft-deleted todo (clears deletedAt) and optionally unarchive it.',
      inputSchema: restoreTodoInput,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      scopeChallenge: requireWriteScope,
    },
    async ({ id, unarchive }, ctx) => {
      const denied = assertScope(ctx, MCP_WRITE_SCOPE)
      if (denied) return errorResult(denied)

      const db = resolveDb()
      try {
        applyTodoMutation(db, {
          client: { deviceId: mcpDeviceId(ctx.http?.authInfo) },
          kind: 'update',
          mutationId: `mcp:${randomUUID()}`,
          todoId: id,
          values: {
            deletedAt: null,
            ...(unarchive === true && { archived: false }),
            updatedAt: now(),
          },
        })
        notifyMutated()

        const currentWeek = resolveCurrentWeek()
        const restored = listTodos(db).find((item) => item.id === id)
        return jsonTextResult({
          currentWeek: weekKey(currentWeek),
          todo: restored ? serializeTodo(restored, currentWeek) : { id },
        })
      } catch (error) {
        if (error instanceof TodoMutationError) {
          return errorResult(error.message)
        }
        throw error
      }
    },
  )

  return server
}

/**
 * Creates a stateless web-standard MCP HTTP handler serving both 2026-07-28
 * per-request exchanges and 2025 Streamable HTTP traffic.
 */
export function createTodosMcpHandler(deps: TodoMcpDependencies = {}): McpHttpHandler {
  return createMcpHandler(() => createTodosMcpServer(deps), { legacy: 'stateless' })
}
