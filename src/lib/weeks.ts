import type { Todo } from '@/db/collections'

/**
 * An ISO 8601 week: weeks start on Monday, and week 1 is the week with the
 * year's first Thursday. `year` is the week's own year, which differs from
 * the calendar year for a few days around New Year (2027-01-01 is in week 53
 * of 2026).
 */
export type Week = { year: number; week: number }

/** The ISO week `date` falls in. */
export function weekOf(date: Temporal.PlainDate): Week {
  const { yearOfWeek: year, weekOfYear: week } = date
  if (year === undefined || week === undefined) {
    throw new Error('Temporal did not return a week for the date.')
  }
  return { year, week }
}

export function getCurrentWeek(): Week {
  return weekOf(Temporal.Now.plainDateISO())
}

/** Negative when `a` is before `b`, zero when they are the same week. */
export function compareWeeks(a: Week, b: Week): number {
  return a.year - b.year || a.week - b.week
}

export function sameWeek(a: Week | null, b: Week | null): boolean {
  return a === b || (a !== null && b !== null && a.year === b.year && a.week === b.week)
}

export function addWeeks(week: Week, weeks: number): Week {
  // January 4th is always in week 1.
  const january4 = new Temporal.PlainDate(week.year, 1, 4)
  return weekOf(january4.add({ weeks: week.week - 1 + weeks }))
}

/** "Week 48", with the year when it isn't the current one: "Week 1, 2027". */
export function formatWeek(week: Week, currentWeek: Week): string {
  return week.year === currentWeek.year ? `Week ${week.week}` : `Week ${week.week}, ${week.year}`
}

/** A todo's week, or null for the backlog. */
export function todoWeek(todo: Pick<Todo, 'weekNumber' | 'weekYear'>): Week | null {
  return todo.weekYear === null || todo.weekNumber === null
    ? null
    : { year: todo.weekYear, week: todo.weekNumber }
}

/** The todo fields for `week`; both null for the backlog. */
export function weekFields(week: Week | null): Pick<Todo, 'weekNumber' | 'weekYear'> {
  return { weekYear: week?.year ?? null, weekNumber: week?.week ?? null }
}

/** A string form for `<select>` values: "2026-W48" (ISO 8601), or "" for the backlog. */
export function weekKey(week: Week | null): string {
  return week ? `${week.year}-W${String(week.week).padStart(2, '0')}` : ''
}

export function parseWeekKey(key: string): Week | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(key)
  return match ? { year: Number(match[1]), week: Number(match[2]) } : null
}
