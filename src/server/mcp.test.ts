import type { AuthInfo } from '@modelcontextprotocol/server'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { openDatabase, type Database } from './db/client'
import { createTodosMcpHandler } from './mcp'
import { MCP_READ_SCOPE, MCP_WRITE_SCOPE } from './mcp-auth'
import { applyTodoMutation, listTodos } from './todos'

const CURRENT_WEEK = { year: 2026, week: 50 }
const RESOURCE_URI = 'https://todos.example.test/api/mcp'
const METADATA_URL = 'https://todos.example.test/.well-known/oauth-protected-resource/api/mcp'

function makeAuth(scopes: string[], clientId = 'openmausbot'): AuthInfo {
  return {
    token: 'test-token',
    clientId,
    scopes,
    expiresAt: Math.floor(Date.now() / 1000) + 600,
    resource: new URL(RESOURCE_URI),
    resourceMetadataUrl: METADATA_URL,
    extra: { sub: 'user-1' },
  }
}

async function rpcCall(
  handler: ReturnType<typeof createTodosMcpHandler>,
  body: Record<string, unknown>,
  authInfo: AuthInfo,
) {
  const response = await handler.fetch(
    new Request(RESOURCE_URI, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...body }),
    }),
    { authInfo },
  )
  const raw = await response.text()
  let parsed: unknown = null
  if (response.headers.get('content-type')?.includes('text/event-stream')) {
    const dataLine = raw
      .split('\n')
      .find((line) => line.startsWith('data: '))
      ?.slice('data: '.length)
    parsed = dataLine ? JSON.parse(dataLine) : null
  } else if (raw) {
    parsed = JSON.parse(raw)
  }
  return { response, parsed }
}

function parseToolJson(rpcResponse: unknown): Record<string, unknown> {
  const result = (
    rpcResponse as { result: { content: Array<{ text: string }>; isError?: boolean } }
  ).result
  expect(result.isError).not.toBe(true)
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>
}

describe('Pile of Todos MCP server', () => {
  let db: Database
  let onMutated: ReturnType<typeof vi.fn<() => void>>
  let tick: number
  let handler: ReturnType<typeof createTodosMcpHandler>

  beforeEach(() => {
    db = openDatabase(':memory:')
    onMutated = vi.fn<() => void>()
    tick = 1_795_000_000_000
    handler = createTodosMcpHandler({
      getDb: () => db,
      getCurrentWeek: () => CURRENT_WEEK,
      onMutated,
      now: () => (tick += 1000),
    })
  })

  it('lists all 6 tools with read/write/destructive annotations and omits hard deletes', async () => {
    const { response, parsed } = await rpcCall(
      handler,
      { method: 'tools/list' },
      makeAuth([MCP_READ_SCOPE]),
    )
    expect(response.status).toBe(200)

    const tools = (
      parsed as {
        result: {
          tools: Array<{ name: string; annotations?: Record<string, boolean> }>
        }
      }
    ).result.tools
    expect(tools.map((tool) => tool.name)).toEqual([
      'list_todos',
      'get_todo',
      'create_todo',
      'update_todo',
      'soft_delete_todo',
      'restore_todo',
    ])

    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    expect(byName.get('list_todos')?.annotations?.readOnlyHint).toBe(true)
    expect(byName.get('soft_delete_todo')?.annotations?.destructiveHint).toBe(true)
    expect(byName.get('restore_todo')?.annotations?.destructiveHint).toBe(false)
  })

  it('creates, lists by lane/week/query, updates, soft-deletes, and restores todos while emitting SSE changes', async () => {
    const rwAuth = makeAuth([MCP_READ_SCOPE, MCP_WRITE_SCOPE], 'omb-client')

    const createMilk = {
      method: 'tools/call',
      params: { name: 'create_todo', arguments: { label: 'Buy milk', idempotencyKey: 'req-1' } },
    }
    const createdBacklog = await rpcCall(handler, createMilk, rwAuth)
    const backlogTodo = parseToolJson(createdBacklog.parsed).todo as {
      id: string
      week: string | null
      schedule: string
    }
    expect(backlogTodo.week).toBeNull()
    expect(backlogTodo.schedule).toBe('backlog')
    expect(onMutated).toHaveBeenCalledTimes(1)

    // A create retry must return the same todo with any later edits intact.
    await rpcCall(
      handler,
      {
        method: 'tools/call',
        params: { name: 'update_todo', arguments: { id: backlogTodo.id, label: 'Buy oat milk' } },
      },
      rwAuth,
    )
    const retried = await rpcCall(handler, createMilk, rwAuth)
    expect(parseToolJson(retried.parsed).todo).toMatchObject({
      id: backlogTodo.id,
      label: 'Buy oat milk',
    })
    expect(listTodos(db)).toHaveLength(1)
    expect(listTodos(db)[0]?.deviceId).toBe('mcp:omb-client')

    // Create a current-week todo and verify lane + query filtering.
    const createdCurrent = await rpcCall(
      handler,
      {
        method: 'tools/call',
        params: {
          name: 'create_todo',
          arguments: { label: 'Ship MCP endpoint', week: '2026-W50' },
        },
      },
      rwAuth,
    )
    const currentTodo = parseToolJson(createdCurrent.parsed).todo as { id: string; week: string }
    expect(currentTodo.week).toBe('2026-W50')

    const currentLane = parseToolJson(
      (
        await rpcCall(
          handler,
          { method: 'tools/call', params: { name: 'list_todos', arguments: { lane: 'current' } } },
          rwAuth,
        )
      ).parsed,
    )
    expect(currentLane.currentWeek).toBe('2026-W50')
    expect(currentLane.count).toBe(1)

    const queried = parseToolJson(
      (
        await rpcCall(
          handler,
          { method: 'tools/call', params: { name: 'list_todos', arguments: { query: 'MILK' } } },
          rwAuth,
        )
      ).parsed,
    )
    expect(queried.count).toBe(1)

    // Update: mark done and archive.
    const updated = parseToolJson(
      (
        await rpcCall(
          handler,
          {
            method: 'tools/call',
            params: {
              name: 'update_todo',
              arguments: { id: currentTodo.id, done: true, archived: true },
            },
          },
          rwAuth,
        )
      ).parsed,
    ).todo as { done: boolean; archived: boolean }
    expect(updated.done).toBe(true)
    expect(updated.archived).toBe(true)

    // Soft-delete and verify hidden by default, visible with includeDeleted, then restored.
    const deleted = await rpcCall(
      handler,
      {
        method: 'tools/call',
        params: { name: 'soft_delete_todo', arguments: { id: currentTodo.id } },
      },
      rwAuth,
    )
    const fetched = await rpcCall(
      handler,
      { method: 'tools/call', params: { name: 'get_todo', arguments: { id: currentTodo.id } } },
      rwAuth,
    )
    expect(parseToolJson(deleted.parsed).todo).toMatchObject({ id: currentTodo.id, deleted: true })
    expect(parseToolJson(fetched.parsed).todo).toEqual(parseToolJson(deleted.parsed).todo)
    const activeAfterDelete = parseToolJson(
      (
        await rpcCall(
          handler,
          { method: 'tools/call', params: { name: 'list_todos', arguments: { lane: 'all' } } },
          rwAuth,
        )
      ).parsed,
    )
    expect(activeAfterDelete.count).toBe(1)

    const withDeleted = parseToolJson(
      (
        await rpcCall(
          handler,
          {
            method: 'tools/call',
            params: { name: 'list_todos', arguments: { lane: 'all', includeDeleted: true } },
          },
          rwAuth,
        )
      ).parsed,
    )
    expect(withDeleted.count).toBe(2)

    const restored = parseToolJson(
      (
        await rpcCall(
          handler,
          {
            method: 'tools/call',
            params: {
              name: 'restore_todo',
              arguments: { id: currentTodo.id, unarchive: true },
            },
          },
          rwAuth,
        )
      ).parsed,
    ).todo as { deleted: boolean; archived: boolean }
    expect(restored.deleted).toBe(false)
    expect(restored.archived).toBe(false)
  })

  it('challenges writes with 403 insufficient_scope when token only has todos:read', async () => {
    const readOnlyAuth = makeAuth([MCP_READ_SCOPE])

    const { response } = await rpcCall(
      handler,
      {
        method: 'tools/call',
        params: { name: 'create_todo', arguments: { label: 'Should fail' } },
      },
      readOnlyAuth,
    )

    expect(response.status).toBe(403)
    const header = response.headers.get('www-authenticate') ?? ''
    expect(header).toContain('error="insufficient_scope"')
    expect(header).toContain(`scope="${MCP_READ_SCOPE} ${MCP_WRITE_SCOPE}"`)
    expect(header).toContain(`resource_metadata="${METADATA_URL}"`)
    expect(listTodos(db)).toHaveLength(0)
  })

  it('challenges reads with 403 insufficient_scope when token only has todos:write', async () => {
    const writeOnlyAuth = makeAuth([MCP_WRITE_SCOPE])

    const { response } = await rpcCall(
      handler,
      { method: 'tools/call', params: { name: 'list_todos', arguments: {} } },
      writeOnlyAuth,
    )

    expect(response.status).toBe(403)
    const header = response.headers.get('www-authenticate') ?? ''
    expect(header).toContain('error="insufficient_scope"')
    expect(header).toContain(`scope="${MCP_READ_SCOPE}"`)
  })

  it('rejects impossible ISO weeks such as 2025-W53', async () => {
    const rwAuth = makeAuth([MCP_READ_SCOPE, MCP_WRITE_SCOPE])
    const { parsed } = await rpcCall(
      handler,
      {
        method: 'tools/call',
        params: { name: 'create_todo', arguments: { label: 'Bad week', week: '2025-W53' } },
      },
      rwAuth,
    )
    const result = (parsed as { result: { isError?: boolean; content: Array<{ text: string }> } })
      .result
    expect(result.isError).toBe(true)
    expect(result.content[0]?.text).toContain('Invalid ISO week')
  })

  it('enforces the 250-character MCP label limit without blocking status updates on longer existing todos', async () => {
    const rwAuth = makeAuth([MCP_READ_SCOPE, MCP_WRITE_SCOPE])
    const atLimit = 'a'.repeat(250)
    const overLimit = 'a'.repeat(251)

    const createdAtLimit = await rpcCall(
      handler,
      {
        method: 'tools/call',
        params: { name: 'create_todo', arguments: { label: atLimit } },
      },
      rwAuth,
    )
    const createdTodo = parseToolJson(createdAtLimit.parsed).todo as { id: string; label: string }
    expect(createdTodo.label).toBe(atLimit)

    for (const call of [
      { name: 'create_todo', arguments: { label: overLimit } },
      { name: 'update_todo', arguments: { id: createdTodo.id, label: overLimit } },
    ]) {
      const rejected = await rpcCall(handler, { method: 'tools/call', params: call }, rwAuth)
      const parsed = rejected.parsed as {
        error?: { message: string }
        result?: { isError?: boolean; content: Array<{ text: string }> }
      }
      const message = parsed.error?.message ?? parsed.result?.content[0]?.text ?? ''
      expect(parsed.error !== undefined || parsed.result?.isError === true).toBe(true)
      expect(message).toContain('250')
    }
    expect(listTodos(db)).toHaveLength(1)

    // Existing todos created outside MCP with >250 chars can still be updated when label is omitted.
    const longId = '00000000-0000-4000-8000-000000000099'
    applyTodoMutation(db, {
      client: { deviceId: 'web' },
      kind: 'create',
      mutationId: 'web:long-todo',
      todoId: longId,
      values: {
        label: 'x'.repeat(400),
        weekYear: null,
        weekNumber: null,
        done: false,
        archived: false,
        createdAt: tick,
        updatedAt: tick,
        deletedAt: null,
      },
    })

    const updated = parseToolJson(
      (
        await rpcCall(
          handler,
          {
            method: 'tools/call',
            params: { name: 'update_todo', arguments: { id: longId, done: true } },
          },
          rwAuth,
        )
      ).parsed,
    ).todo as { done: boolean; label: string }
    expect(updated.done).toBe(true)
    expect(updated.label).toHaveLength(400)
  })
})
