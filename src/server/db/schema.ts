import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const todos = sqliteTable(
  'todos',
  {
    id: text().primaryKey(),
    label: text().notNull(),
    /** ISO week-numbering year; null together with week_number for the backlog. */
    weekYear: integer('week_year'),
    weekNumber: integer('week_number'),
    done: integer({ mode: 'boolean' }).notNull(),
    archived: integer({ mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    deletedAt: integer('deleted_at'),
    deviceId: text('device_id'),
  },
  (table) => [
    index('todos_updated_at_idx').on(table.updatedAt),
    check('todos_week_check', sql`(${table.weekYear} is null) = (${table.weekNumber} is null)`),
  ],
)

/** One row per accepted client mutation; replays return the stored result. */
export const appliedMutations = sqliteTable('applied_mutations', {
  mutationId: text('mutation_id').primaryKey(),
  todoId: text('todo_id').notNull(),
  appliedAt: integer('applied_at').notNull(),
})

/** Signed-in browsers. The cookie holds a random token; only its hash is stored. */
export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    /** The account's username at the provider (or "Local" for the dev sign-in), shown in the header. */
    displayName: text('display_name').notNull(),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
  },
  (table) => [index('sessions_expires_at_idx').on(table.expiresAt)],
)

/**
 * Sign-ins in progress: the OAuth `state` (hashed), where to go afterwards,
 * and the PKCE verifier and nonce the callback checks. Single use, 10 minutes.
 */
export const oauthStates = sqliteTable('oauth_states', {
  stateHash: text('state_hash').primaryKey(),
  returnTo: text('return_to').notNull(),
  codeVerifier: text('code_verifier').notNull(),
  nonce: text().notNull(),
  expiresAt: integer('expires_at').notNull(),
})
