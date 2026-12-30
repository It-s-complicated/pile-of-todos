import { describe, expect, it } from 'vite-plus/test'

import { addWeeks, compareWeeks, parseWeekKey, sameWeek, weekKey, weekOf } from './weeks'

const date = (iso: string) => Temporal.PlainDate.from(iso)

describe('weeks', () => {
  it('uses the ISO week and its own year', () => {
    expect(weekOf(date('2026-11-22'))).toEqual({ year: 2026, week: 47 })
    // 2026 has 53 weeks; New Year's Day 2027 is a Friday in week 53 of 2026.
    expect(weekOf(date('2027-01-01'))).toEqual({ year: 2026, week: 53 })
    expect(weekOf(date('2027-01-04'))).toEqual({ year: 2027, week: 1 })
    // Monday 2025-12-29 already belongs to week 1 of 2026.
    expect(weekOf(date('2025-12-29'))).toEqual({ year: 2026, week: 1 })
  })

  it('adds weeks across the year boundary', () => {
    expect(addWeeks({ year: 2026, week: 52 }, 1)).toEqual({ year: 2026, week: 53 })
    expect(addWeeks({ year: 2026, week: 52 }, 2)).toEqual({ year: 2027, week: 1 })
    expect(addWeeks({ year: 2027, week: 52 }, 1)).toEqual({ year: 2028, week: 1 })
    expect(addWeeks({ year: 2027, week: 1 }, -1)).toEqual({ year: 2026, week: 53 })
  })

  it('orders by year, then week', () => {
    expect(compareWeeks({ year: 2027, week: 1 }, { year: 2026, week: 53 })).toBeGreaterThan(0)
    expect(compareWeeks({ year: 2026, week: 5 }, { year: 2026, week: 5 })).toBe(0)
  })

  it('compares week equality including null and year boundaries', () => {
    expect(sameWeek(null, null)).toBe(true)
    expect(sameWeek(null, { year: 2026, week: 53 })).toBe(false)
    expect(sameWeek({ year: 2026, week: 53 }, { year: 2026, week: 53 })).toBe(true)
    expect(sameWeek({ year: 2026, week: 53 }, { year: 2027, week: 1 })).toBe(false)
  })

  it('round-trips select values', () => {
    expect(weekKey({ year: 2027, week: 1 })).toBe('2027-W01')
    expect(weekKey(null)).toBe('')
    expect(parseWeekKey('2027-W01')).toEqual({ year: 2027, week: 1 })
    expect(parseWeekKey('')).toBeNull()
  })
})
