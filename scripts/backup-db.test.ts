import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { backupDatabase } from './backup-db.ts'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('backupDatabase', () => {
  it('writes a consistent WAL backup and keeps only the latest 7 nightly files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pile-of-todos-backup-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'todos.db')

    const client = new DatabaseSync(dbPath)
    client.exec('PRAGMA journal_mode = WAL')
    client.exec('CREATE TABLE items (id TEXT PRIMARY KEY)')
    client.exec("INSERT INTO items VALUES ('a'), ('b')")
    client.close()

    for (let day = 1; day <= 9; day++) {
      const date = `2026-12-${String(day).padStart(2, '0')}`
      backupDatabase({ databasePath: dbPath, date, keep: 7 })
    }

    const backupDir = join(dir, 'backups')
    const files = readdirSync(backupDir).toSorted()
    expect(files).toEqual([
      'nightly-2026-12-03.db',
      'nightly-2026-12-04.db',
      'nightly-2026-12-05.db',
      'nightly-2026-12-06.db',
      'nightly-2026-12-07.db',
      'nightly-2026-12-08.db',
      'nightly-2026-12-09.db',
    ])

    // Verify backup contents are readable
    const latest = join(backupDir, 'nightly-2026-12-09.db')
    expect(existsSync(latest)).toBe(true)
    const restored = new DatabaseSync(latest)
    try {
      const rows = restored.prepare('SELECT id FROM items ORDER BY id').all()
      expect(rows).toEqual([{ id: 'a' }, { id: 'b' }])
    } finally {
      restored.close()
    }
  })
})
