import { describe, expect, it } from 'vite-plus/test'

import { serverTodo } from '@/test/fake-todo-server'

import { getSchedule, getView, getWeekOptions, laneForWeek, todosInView } from './views'

const w = (year: number, week: number) => ({ year, week })
const current = w(2026, 52)

describe('lanes', () => {
  it('places a week relative to the current one, across years', () => {
    expect(
      [null, w(2026, 52), w(2026, 53), w(2027, 1), w(2026, 51), w(2025, 53)].map((week) =>
        getSchedule(week, current),
      ),
    ).toEqual(['backlog', 'current', 'future', 'future', 'past', 'past'])
    expect(
      [null, w(2026, 52), w(2027, 2), w(2026, 12)].map((week) => laneForWeek(week, current)),
    ).toEqual(['/backlog', '/current', '/future', '/unfinished'])
  })

  it("puts last year's todos in Unfinished, not Future", () => {
    const todo = serverTodo('From last year', { weekYear: 2025, weekNumber: 52 })

    expect(todosInView([todo], getView('/unfinished'), w(2026, 1))).toEqual([todo])
    expect(todosInView([todo], getView('/future'), w(2026, 1))).toEqual([])
  })

  it('offers backlog, this week and the next three, into the next year', () => {
    expect(getWeekOptions(current)).toEqual([
      { value: null, label: 'Backlog' },
      { value: w(2026, 52), label: 'Week 52 (current)' },
      { value: w(2026, 53), label: 'Week 53' },
      { value: w(2027, 1), label: 'Week 1, 2027' },
      { value: w(2027, 2), label: 'Week 2, 2027' },
    ])
  })

  it("also offers a todo's own past week, so the select can show it", () => {
    expect(getWeekOptions(current, w(2026, 40)).map((option) => option.label)).toEqual([
      'Backlog',
      'Week 40',
      'Week 52 (current)',
      'Week 53',
      'Week 1, 2027',
      'Week 2, 2027',
    ])
    expect(getWeekOptions(current, w(2025, 52))[1]?.label).toBe('Week 52, 2025')
    expect(getWeekOptions(current, w(2027, 10)).at(-1)?.label).toBe('Week 10, 2027')
    expect(getWeekOptions(current, w(2027, 1))).toHaveLength(5)
  })

  it('lists a lane oldest first, without deleted todos', () => {
    const newer = serverTodo('Newer', { createdAt: 20 })
    const older = serverTodo('Older', { createdAt: 10 })
    const deleted = serverTodo('Deleted', { deletedAt: 30 })

    expect(
      todosInView([newer, deleted, older], getView('/backlog'), current).map((todo) => todo.label),
    ).toEqual(['Older', 'Newer'])
  })
})
