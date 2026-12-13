import 'server-only'

import { resolve } from 'node:path'
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite'
import { env } from 'virtual:solid-env/server'

import { openAndMigrate } from './migrate'

export type Database = NodeSQLiteDatabase

/** Paths resolve from the working directory: the repo root locally, /app in the container. */
const DEFAULT_DATABASE_PATH = 'data/todos.db'
const DEFAULT_MIGRATIONS_FOLDER = 'drizzle'

export function openDatabase(
  path: string,
  migrationsFolder: string = resolve(DEFAULT_MIGRATIONS_FOLDER),
): Database {
  return openAndMigrate(path, migrationsFolder).db
}

let database: Database | undefined

/**
 * The app's database, opened and migrated on first use. Opening lazily keeps
 * `vp build` (which imports the server once to prerender the shell) from
 * creating or migrating a database.
 */
export function getDatabase(): Database {
  database ??= openDatabase(resolve(env.DATABASE_PATH ?? DEFAULT_DATABASE_PATH))
  return database
}
