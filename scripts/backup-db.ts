import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, unlinkSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const DEFAULT_KEEP = 7

/**
 * Writes a consistent nightly SQLite backup using `VACUUM INTO` and keeps only
 * the most recent `keep` nightly backups in `<dirname(databasePath)>/backups`.
 */
export function backupDatabase(options: { databasePath: string; date?: string; keep?: number }): {
  backupPath: string
  pruned: string[]
} {
  const databasePath = resolve(options.databasePath)
  if (!existsSync(databasePath)) {
    throw new Error(`Database file does not exist: ${databasePath}`)
  }

  const date = options.date ?? Temporal.Now.plainDateISO('UTC').toString()
  const keep = options.keep ?? DEFAULT_KEEP
  const backupDir = join(dirname(databasePath), 'backups')
  mkdirSync(backupDir, { recursive: true })

  const finalPath = join(backupDir, `nightly-${date}.db`)
  const tempPath = join(backupDir, `.nightly-${date}-${process.pid}-${Date.now()}.tmp.db`)

  const client = new DatabaseSync(databasePath)
  try {
    client.exec('PRAGMA busy_timeout = 5000')
    client.exec(`VACUUM INTO '${tempPath.replaceAll("'", "''")}'`)
  } catch (error) {
    rmSync(tempPath, { force: true })
    throw error
  } finally {
    client.close()
  }

  renameSync(tempPath, finalPath)

  const nightlyFiles = readdirSync(backupDir)
    .filter((name) => /^nightly-\d{4}-\d{2}-\d{2}\.db$/.test(name))
    .toSorted()

  const pruned: string[] = []
  const excess = nightlyFiles.length - keep
  for (let index = 0; index < excess; index++) {
    const fileName = nightlyFiles[index]!
    const target = join(backupDir, fileName)
    unlinkSync(target)
    pruned.push(target)
  }

  return { backupPath: finalPath, pruned }
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isEntrypoint) {
  const databasePath = process.env.DATABASE_PATH || 'data/todos.db'
  const keep = process.env.BACKUP_KEEP ? Number(process.env.BACKUP_KEEP) : DEFAULT_KEEP
  const { backupPath, pruned } = backupDatabase({ databasePath, keep })
  console.log(`Backup written: ${backupPath}`)
  if (pruned.length > 0) {
    console.log(`Pruned ${pruned.length} old backup(s): ${pruned.join(', ')}`)
  }
}
