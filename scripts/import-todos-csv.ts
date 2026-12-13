import { mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { migrate } from 'drizzle-orm/node-sqlite/migrator'

export type ImportedTodoRow = {
  id: string
  label: string
  weekYear: number | null
  weekNumber: number | null
  done: boolean
  archived: boolean
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  deviceId: string | null
}

export type ImportSummary = {
  total: number
  inserted: number
  skipped: number
  counts: {
    backlog: number
    current: number
    future: number
    unfinished: number
    completed: number
    archived: number
    activeTotal: number
  }
}

const REQUIRED_COLUMNS = [
  'id',
  'label',
  'week_number',
  'done',
  'archived',
  'created_at',
  'updated_at',
] as const

const MAX_TIMESTAMP_MS = 253_402_300_799_999

/**
 * Parses RFC 4180 CSV (including quoted fields, escaped quotes, embedded commas
 * and newlines, CRLF/LF endings, and an optional UTF-8 BOM).
 */
export function parseCsv(input: string): string[][] {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let fieldWasQuoted = false

  for (let index = 0; index < text.length; index++) {
    const char = text[index]!

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index++
        } else {
          inQuotes = false
        }
      } else {
        field += char
      }
      continue
    }

    if (char === '"' && field.length === 0 && !fieldWasQuoted) {
      inQuotes = true
      fieldWasQuoted = true
    } else if (char === ',') {
      row.push(field)
      field = ''
      fieldWasQuoted = false
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') {
        index++
      }
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      fieldWasQuoted = false
    } else {
      field += char
    }
  }

  if (inQuotes) {
    throw new Error('Unterminated quoted field in CSV.')
  }

  if (field.length > 0 || fieldWasQuoted || row.length > 0) {
    row.push(field)
    rows.push(row)
  }

  return rows.filter((candidate) => !(candidate.length === 1 && candidate[0] === ''))
}

/**
 * Derives ISO week-year for a legacy row that only has `week_number`, matching
 * the `20261122222541_todo_week_year` SQLite migration: the UTC ISO week-year
 * of `created_at`, plus or minus one when `week_number` is more than 26 weeks
 * away from the creation week.
 */
export function deriveWeekYear(weekNumber: number | null, createdAtMs: number): number | null {
  if (weekNumber === null) {
    return null
  }

  const createdDate = Temporal.Instant.fromEpochMilliseconds(createdAtMs)
    .toZonedDateTimeISO('UTC')
    .toPlainDate()
  const createdYear = createdDate.yearOfWeek
  const createdWeek = createdDate.weekOfYear

  if (createdYear === undefined || createdWeek === undefined) {
    throw new Error(`Could not derive ISO week for timestamp ${createdAtMs}.`)
  }

  if (weekNumber < createdWeek - 26) {
    return createdYear + 1
  }
  if (weekNumber > createdWeek + 26) {
    return createdYear - 1
  }
  return createdYear
}

function parseBooleanField(raw: string, column: string, rowNumber: number): boolean {
  const normalized = raw.trim().toLowerCase()
  if (normalized === 't' || normalized === 'true' || normalized === '1') return true
  if (normalized === 'f' || normalized === 'false' || normalized === '0') return false
  throw new Error(`Row ${rowNumber}: invalid boolean for "${column}": ${JSON.stringify(raw)}`)
}

function parseIntegerField(raw: string, column: string, rowNumber: number): number {
  const trimmed = raw.trim()
  if (!/^-?\d+$/.test(trimmed)) {
    throw new Error(`Row ${rowNumber}: invalid integer for "${column}": ${JSON.stringify(raw)}`)
  }
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value)) {
    throw new Error(
      `Row ${rowNumber}: out-of-range integer for "${column}": ${JSON.stringify(raw)}`,
    )
  }
  return value
}

function parseOptionalIntegerField(
  raw: string | undefined,
  column: string,
  rowNumber: number,
): number | null {
  if (raw === undefined || raw.trim() === '') {
    return null
  }
  return parseIntegerField(raw, column, rowNumber)
}

function parseTimestampField(raw: string, column: string, rowNumber: number): number {
  const value = parseIntegerField(raw, column, rowNumber)
  if (value < 0 || value > MAX_TIMESTAMP_MS) {
    throw new Error(`Row ${rowNumber}: timestamp out of range for "${column}": ${value}`)
  }
  return value
}

export function parseTodosCsv(csvContent: string): ImportedTodoRow[] {
  const rows = parseCsv(csvContent)
  if (rows.length === 0) {
    return []
  }

  const header = rows[0]!.map((column) => column.trim())
  const columnIndex = new Map<string, number>()
  for (const [index, name] of header.entries()) {
    columnIndex.set(name, index)
  }

  for (const required of REQUIRED_COLUMNS) {
    if (!columnIndex.has(required)) {
      throw new Error(`Missing required CSV column "${required}". Found: ${header.join(', ')}`)
    }
  }

  const field = (record: string[], name: string): string | undefined => {
    const index = columnIndex.get(name)
    return index === undefined ? undefined : record[index]
  }

  const parsed: ImportedTodoRow[] = []

  for (let index = 1; index < rows.length; index++) {
    const record = rows[index]!
    const rowNumber = index + 1

    if (record.length !== header.length) {
      throw new Error(
        `Row ${rowNumber}: expected ${header.length} columns, found ${record.length}.`,
      )
    }

    const id = (field(record, 'id') ?? '').trim()
    if (!id) {
      throw new Error(`Row ${rowNumber}: "id" cannot be empty.`)
    }

    const label = field(record, 'label') ?? ''
    if (label.trim().length === 0 || label.length > 500) {
      throw new Error(
        `Row ${rowNumber} (${id}): "label" must be 1..500 characters (got ${label.length}).`,
      )
    }

    const createdAt = parseTimestampField(
      field(record, 'created_at') ?? '',
      'created_at',
      rowNumber,
    )
    const updatedAt = parseTimestampField(
      field(record, 'updated_at') ?? '',
      'updated_at',
      rowNumber,
    )

    const deletedAtRaw = field(record, 'deleted_at')
    const deletedAt =
      deletedAtRaw === undefined || deletedAtRaw.trim() === ''
        ? null
        : parseTimestampField(deletedAtRaw, 'deleted_at', rowNumber)

    const weekNumber = parseOptionalIntegerField(
      field(record, 'week_number'),
      'week_number',
      rowNumber,
    )
    if (weekNumber !== null && (weekNumber < 1 || weekNumber > 53)) {
      throw new Error(`Row ${rowNumber} (${id}): "week_number" must be 1..53 (got ${weekNumber}).`)
    }

    const explicitWeekYear = parseOptionalIntegerField(
      field(record, 'week_year'),
      'week_year',
      rowNumber,
    )
    if (weekNumber === null && explicitWeekYear !== null) {
      throw new Error(
        `Row ${rowNumber} (${id}): "week_year" is set (${explicitWeekYear}) without "week_number".`,
      )
    }
    const weekYear =
      weekNumber === null ? null : (explicitWeekYear ?? deriveWeekYear(weekNumber, createdAt))

    const done = parseBooleanField(field(record, 'done') ?? '', 'done', rowNumber)
    const archived = parseBooleanField(field(record, 'archived') ?? '', 'archived', rowNumber)

    const deviceIdRaw = field(record, 'device_id')
    const deviceId = deviceIdRaw === undefined || deviceIdRaw === '' ? null : deviceIdRaw

    parsed.push({
      id,
      label,
      weekYear,
      weekNumber,
      done,
      archived,
      createdAt,
      updatedAt,
      deletedAt,
      deviceId,
    })
  }

  return parsed
}

function currentIsoWeek(now: Temporal.PlainDate = Temporal.Now.plainDateISO()) {
  const year = now.yearOfWeek
  const week = now.weekOfYear
  if (year === undefined || week === undefined) {
    throw new Error('Temporal did not return an ISO week for today.')
  }
  return { year, week }
}

/**
 * Imports todos from a CSV string into the SQLite database at `databasePath`.
 * Runs Drizzle migrations first and inserts rows idempotently (`INSERT OR IGNORE`
 * on `id`) inside a single transaction.
 */
export function importTodosCsv(
  csvContent: string,
  options: {
    databasePath: string
    migrationsFolder?: string
    today?: Temporal.PlainDate
  },
): ImportSummary {
  const rows = parseTodosCsv(csvContent)
  const migrationsFolder = options.migrationsFolder ?? resolve('drizzle')

  if (options.databasePath !== ':memory:') {
    mkdirSync(dirname(options.databasePath), { recursive: true })
  }

  const client = new DatabaseSync(options.databasePath)
  try {
    client.exec('PRAGMA journal_mode = WAL')
    client.exec('PRAGMA foreign_keys = ON')
    client.exec('PRAGMA busy_timeout = 5000')

    const db = drizzle({ client })
    migrate(db, { migrationsFolder })

    const insert = client.prepare(
      `INSERT OR IGNORE INTO todos (
        id, label, week_year, week_number, done, archived,
        created_at, updated_at, deleted_at, device_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )

    let inserted = 0
    client.exec('BEGIN')
    try {
      for (const row of rows) {
        const result = insert.run(
          row.id,
          row.label,
          row.weekYear,
          row.weekNumber,
          row.done ? 1 : 0,
          row.archived ? 1 : 0,
          row.createdAt,
          row.updatedAt,
          row.deletedAt,
          row.deviceId,
        )
        inserted += Number(result.changes)
      }
      client.exec('COMMIT')
    } catch (error) {
      client.exec('ROLLBACK')
      throw error
    }

    const activeRows = client
      .prepare('SELECT week_year, week_number, done, archived FROM todos WHERE deleted_at IS NULL')
      .all() as Array<{
      week_year: number | null
      week_number: number | null
      done: number
      archived: number
    }>

    const current = currentIsoWeek(options.today)
    const counts = {
      backlog: 0,
      current: 0,
      future: 0,
      unfinished: 0,
      completed: 0,
      archived: 0,
      activeTotal: activeRows.length,
    }

    for (const row of activeRows) {
      const done = row.done !== 0
      const archived = row.archived !== 0
      if (archived) {
        counts.archived++
        continue
      }
      if (done) {
        counts.completed++
      }
      if (row.week_year === null || row.week_number === null) {
        counts.backlog++
      } else {
        const order = row.week_year - current.year || row.week_number - current.week
        if (order === 0) {
          counts.current++
        } else if (order > 0) {
          counts.future++
        } else if (!done) {
          counts.unfinished++
        }
      }
    }

    return {
      total: rows.length,
      inserted,
      skipped: rows.length - inserted,
      counts,
    }
  } finally {
    client.close()
  }
}

function parseCliArgs(argv: string[]): { csvPath: string; databasePath: string } {
  let csvPath: string | undefined
  let databasePath = process.env.DATABASE_PATH || 'data/todos.db'

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    if (arg === '--db') {
      const next = argv[index + 1]
      if (!next) {
        throw new Error('Missing value for --db.')
      }
      databasePath = next
      index++
    } else if (arg === '-h' || arg === '--help') {
      console.log('Usage: vpx scripts/import-todos-csv.ts <todos.csv> [--db <path/to/todos.db>]')
      process.exit(0)
    } else if (!csvPath) {
      csvPath = arg
    } else {
      throw new Error(`Unexpected argument: ${arg}`)
    }
  }

  if (!csvPath) {
    throw new Error('Usage: vpx scripts/import-todos-csv.ts <todos.csv> [--db <path/to/todos.db>]')
  }

  return { csvPath: resolve(csvPath), databasePath: resolve(databasePath) }
}

const isEntrypoint =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isEntrypoint) {
  const { csvPath, databasePath } = parseCliArgs(process.argv.slice(2))
  const csvContent = readFileSync(csvPath, 'utf8')
  const summary = importTodosCsv(csvContent, { databasePath })

  console.log(`Database: ${databasePath}`)
  console.log(
    `CSV rows: ${summary.total} (inserted: ${summary.inserted}, skipped existing: ${summary.skipped})`,
  )
  console.log('View counts (non-deleted rows in DB):')
  console.log(`  Backlog:    ${summary.counts.backlog}`)
  console.log(`  Current:    ${summary.counts.current}`)
  console.log(`  Future:     ${summary.counts.future}`)
  console.log(`  Unfinished: ${summary.counts.unfinished}`)
  console.log(`  Completed:  ${summary.counts.completed}`)
  console.log(`  Archived:   ${summary.counts.archived}`)
  console.log(`  Total:      ${summary.counts.activeTotal}`)
}
