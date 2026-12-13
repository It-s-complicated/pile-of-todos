import { cpSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vite-plus/test'

import { openAndMigrate } from '../src/server/db/migrate.ts'
import { deriveWeekYear, importTodosCsv, parseCsv, parseTodosCsv } from './import-todos-csv.ts'

const tempDirs: string[] = []

function makeTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pile-of-todos-import-'))
  tempDirs.push(dir)
  return join(dir, 'todos.db')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('parseCsv', () => {
  it('handles quoted commas, escaped quotes, embedded newlines, CRLF, and BOM', () => {
    const csv = [
      '\uFEFFid,label,notes',
      '1,"Buy ""milk"", bread","line 1',
      'line 2"',
      '2,plain,',
    ].join('\r\n')

    expect(parseCsv(csv)).toEqual([
      ['id', 'label', 'notes'],
      ['1', 'Buy "milk", bread', 'line 1\r\nline 2'],
      ['2', 'plain', ''],
    ])
  })

  it('throws on an unterminated quoted field', () => {
    expect(() => parseCsv('id,label\n1,"unclosed')).toThrow(/Unterminated quoted field/)
  })
})

describe('deriveWeekYear', () => {
  it('returns null for backlog items', () => {
    expect(deriveWeekYear(null, Date.UTC(2026, 11, 13))).toBeNull()
  })

  it('derives the same year when week is within 26 weeks of creation', () => {
    // 2026-06-15 is in ISO 2026-W25
    expect(deriveWeekYear(26, Date.UTC(2026, 5, 15))).toBe(2026)
  })

  it('rolls forward to next year when a low week is planned late in the year', () => {
    // 2026-12-20 is in ISO 2026-W51; planning week 2 means 2027-W02
    expect(deriveWeekYear(2, Date.UTC(2026, 11, 20))).toBe(2027)
  })

  it('rolls back to previous year when a high week is planned early in the year', () => {
    // 2027-01-06 is in ISO 2027-W01; week 52 belongs to 2026
    expect(deriveWeekYear(52, Date.UTC(2027, 0, 6))).toBe(2026)
  })

  it('matches ISO week-year around 53-week boundary dates', () => {
    // 2027-01-01 is Friday of ISO 2026-W53
    expect(deriveWeekYear(53, Date.UTC(2027, 0, 1))).toBe(2026)
    expect(deriveWeekYear(1, Date.UTC(2027, 0, 1))).toBe(2027)
  })
})

describe('parseTodosCsv & importTodosCsv', () => {
  const sampleCsv = [
    'id,label,week_number,done,archived,created_at,updated_at,deleted_at,device_id',
    // Backlog item with multiline quoted label & comma
    `t-backlog,"Buy ""oat"" milk,\ncheck fridge",,f,f,${Date.UTC(2026, 10, 1)},${Date.UTC(2026, 10, 2)},,device-1`,
    // Current week (2026-W50 for today = 2026-12-13)
    `t-current,Ship Coolify deploy,50,f,f,${Date.UTC(2026, 11, 10)},${Date.UTC(2026, 11, 10)},,device-1`,
    // Future week crossing into 2027 (created in W50, planned for W02 -> 2027-W02)
    `t-future,New year planning,2,f,f,${Date.UTC(2026, 11, 10)},${Date.UTC(2026, 11, 11)},,`,
    // Past week unfinished (2026-W48)
    `t-unfinished,Old unfinished task,48,f,f,${Date.UTC(2026, 10, 25)},${Date.UTC(2026, 10, 25)},,device-2`,
    // Completed (not archived) in current week
    `t-done,Completed task,50,t,f,${Date.UTC(2026, 11, 8)},${Date.UTC(2026, 11, 9)},,device-2`,
    // Archived task
    `t-archived,Archived task,45,t,t,${Date.UTC(2026, 10, 1)},${Date.UTC(2026, 10, 5)},,device-2`,
  ].join('\n')

  it('imports rows, derives week_year, computes view counts, and is idempotent on re-import', () => {
    const databasePath = makeTempDbPath()
    const today = Temporal.PlainDate.from('2026-12-13') // 2026-W50

    const first = importTodosCsv(sampleCsv, { databasePath, today })
    expect(first).toEqual({
      total: 6,
      inserted: 6,
      skipped: 0,
      counts: {
        backlog: 1,
        current: 2, // t-current and t-done (both unarchived in W50)
        future: 1, // t-future (2027-W02)
        unfinished: 1, // t-unfinished (2026-W48)
        completed: 1, // t-done
        archived: 1, // t-archived
        activeTotal: 6,
      },
    })

    // Verify stored rows directly in SQLite
    const db = new DatabaseSync(databasePath)
    try {
      const futureRow = db
        .prepare('SELECT week_year, week_number, device_id FROM todos WHERE id = ?')
        .get('t-future') as { week_year: number; week_number: number; device_id: string | null }
      expect(futureRow).toEqual({ week_year: 2027, week_number: 2, device_id: null })

      const backlogRow = db
        .prepare('SELECT label, week_year, week_number FROM todos WHERE id = ?')
        .get('t-backlog') as { label: string; week_year: number | null; week_number: number | null }
      expect(backlogRow).toEqual({
        label: 'Buy "oat" milk,\ncheck fridge',
        week_year: null,
        week_number: null,
      })
    } finally {
      db.close()
    }

    // Second run with the same CSV + 1 new row skips existing rows and inserts only the new one
    const secondCsv =
      sampleCsv +
      `\nt-new,Another backlog item,,false,false,${Date.UTC(2026, 11, 13)},${Date.UTC(2026, 11, 13)},,device-3`
    const second = importTodosCsv(secondCsv, { databasePath, today })
    expect(second.total).toBe(7)
    expect(second.inserted).toBe(1)
    expect(second.skipped).toBe(6)
    expect(second.counts.backlog).toBe(2)
    expect(second.counts.activeTotal).toBe(7)
  })

  it('backs up an existing database before applying pending migrations', () => {
    const databasePath = makeTempDbPath()
    const oldMigrations = join(dirname(databasePath), 'old-migrations')
    cpSync('drizzle/20261122194140_init', join(oldMigrations, '20261122194140_init'), {
      recursive: true,
    })
    openAndMigrate(databasePath, oldMigrations).client.close()

    importTodosCsv(sampleCsv, { databasePath, today: Temporal.PlainDate.from('2026-12-13') })

    expect(readdirSync(join(dirname(databasePath), 'backups'))).toEqual([
      expect.stringMatching(/^pre-migration-2-\d+\.db$/),
    ])
  })

  it('rejects missing required columns and invalid row values', () => {
    expect(() => parseTodosCsv('id,label\n1,test')).toThrow(/Missing required CSV column/)
    expect(() =>
      parseTodosCsv(
        `id,label,week_number,done,archived,created_at,updated_at\n1,test,54,f,f,${Date.UTC(2026, 0, 1)},${Date.UTC(2026, 0, 1)}`,
      ),
    ).toThrow(/week_number/)
  })
})
