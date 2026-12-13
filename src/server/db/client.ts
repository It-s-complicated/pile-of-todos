import 'server-only'

import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { drizzle, type NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite'
import { migrate } from 'drizzle-orm/node-sqlite/migrator'
import { env } from 'virtual:solid-env/server'

export type Database = NodeSQLiteDatabase

/** Paths resolve from the working directory: the repo root locally, /app in the container. */
const DEFAULT_DATABASE_PATH = 'data/todos.db'
const DEFAULT_MIGRATIONS_FOLDER = 'drizzle'

function countAppliedMigrations(client: DatabaseSync): number {
  const table = client
    .prepare(
      "select name from sqlite_master where type = 'table' and name = '__drizzle_migrations'",
    )
    .get()

  if (!table) {
    return 0
  }

  const row = client.prepare('select count(*) as count from __drizzle_migrations').get() as {
    count: number
  }

  return row.count
}

/**
 * Copies the database aside before pending migrations run, so a bad
 * migration can be undone by restoring the copy and redeploying the previous
 * image.
 */
function backupBeforeMigrating(client: DatabaseSync, path: string, migrationsFolder: string) {
  const migrations = readMigrationFiles({ migrationsFolder })
  const applied = countAppliedMigrations(client)

  if (applied >= migrations.length) {
    return
  }

  const backupDir = join(dirname(path), 'backups')
  mkdirSync(backupDir, { recursive: true })
  const target = join(backupDir, `pre-migration-${applied + 1}-${Date.now()}.db`)

  // VACUUM INTO writes a consistent copy even with a WAL file present.
  client.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`)
}

export function openDatabase(
  path: string,
  migrationsFolder: string = resolve(DEFAULT_MIGRATIONS_FOLDER),
): Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true })
  }

  // Checked before opening: opening (and switching to WAL) creates the file.
  const isNewDatabase = path === ':memory:' || !existsSync(path) || statSync(path).size === 0
  const client = new DatabaseSync(path)
  client.exec('PRAGMA journal_mode = WAL')
  client.exec('PRAGMA foreign_keys = ON')
  client.exec('PRAGMA busy_timeout = 5000')

  if (!isNewDatabase) {
    backupBeforeMigrating(client, path, migrationsFolder)
  }

  const db = drizzle({ client })
  migrate(db, { migrationsFolder })

  return db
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
