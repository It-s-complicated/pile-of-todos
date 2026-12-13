import type { Todo } from '@/db/collections'
import { addWeeks, compareWeeks, formatWeek, todoWeek, type Week } from '@/lib/weeks'

/** Where a todo's week puts it relative to the current week. */
export type Schedule = 'backlog' | 'current' | 'future' | 'past'

export function getSchedule(week: Week | null, currentWeek: Week): Schedule {
  if (week === null) return 'backlog'
  const order = compareWeeks(week, currentWeek)
  return order === 0 ? 'current' : order > 0 ? 'future' : 'past'
}

const scheduleOf = (todo: Todo, currentWeek: Week) => getSchedule(todoWeek(todo), currentWeek)

export type TodoView = {
  path: `/${string}`
  label: string
  title: (currentWeek: Week) => string
  subtitle: (currentWeek: Week) => string
  empty: { title: string; subtitle: string }
  /** Whether a todo that isn't deleted belongs in this lane. */
  includes: (todo: Todo, currentWeek: Week) => boolean
}

export const views = [
  {
    path: '/backlog',
    label: 'Backlog',
    title: () => 'The Backlog',
    subtitle: () =>
      'Capture work that does not have a week yet. Use this lane when you are still triaging.',
    empty: {
      title: 'Backlog is empty',
      subtitle: 'Use this lane for tasks you want to keep, but have not scheduled yet.',
    },
    includes: (todo, week) => scheduleOf(todo, week) === 'backlog' && !todo.archived,
  },
  {
    path: '/current',
    label: 'Current',
    title: (week) => `Current Week · ${week.week}`,
    subtitle: (week) =>
      `The work you intend to finish in week ${week.week} of ${week.year}. Keep this lane focused on real commitments.`,
    empty: {
      title: 'No tasks for this week',
      subtitle: 'This lane holds the work you plan to finish before the week closes.',
    },
    includes: (todo, week) => scheduleOf(todo, week) === 'current' && !todo.archived,
  },
  {
    path: '/future',
    label: 'Future',
    title: () => 'Future Weeks',
    subtitle: () =>
      'Scheduled work beyond this week. Use this lane to park commitments for later weeks.',
    empty: {
      title: 'No future-week tasks',
      subtitle:
        'Tasks assigned to weeks after the current one collect here until their week arrives.',
    },
    includes: (todo, week) => scheduleOf(todo, week) === 'future' && !todo.archived,
  },
  {
    path: '/unfinished',
    label: 'Unfinished',
    title: () => 'Unfinished',
    subtitle: () =>
      'Past-week tasks that still need a decision. Finish, reschedule, or move them back to backlog.',
    empty: {
      title: 'No unfinished tasks',
      subtitle: 'Incomplete tasks from past weeks appear here for review and rescheduling.',
    },
    includes: (todo, week) => scheduleOf(todo, week) === 'past' && !todo.done && !todo.archived,
  },
  {
    path: '/finished',
    label: 'Completed',
    title: () => 'Completed',
    subtitle: () => 'Finished tasks stay here until you archive them.',
    empty: {
      title: 'No completed tasks',
      subtitle: 'Tasks you mark done appear here before you archive them.',
    },
    includes: (todo) => todo.done && !todo.archived,
  },
  {
    path: '/archived',
    label: 'Archived',
    title: () => 'Archives',
    subtitle: () => 'Closed tasks you want out of active planning.',
    empty: {
      title: 'No archived tasks',
      subtitle: 'Archived tasks are hidden from active planning lanes and collected here.',
    },
    includes: (todo) => todo.archived,
  },
] as const satisfies readonly TodoView[]

export type ViewPath = (typeof views)[number]['path']

/** The lanes in the header; the rest sit in the "More views" panel. */
export const primaryViews = views.slice(0, 4)
export const moreViews = views.slice(4)

export function findView(path: string): TodoView | undefined {
  return views.find((view) => view.path === path)
}

export function getView(path: ViewPath): TodoView {
  return findView(path)!
}

/** The todos a lane shows, oldest first. */
export function todosInView(todos: readonly Todo[], view: TodoView, currentWeek: Week): Todo[] {
  return todos
    .filter((todo) => todo.deletedAt === null && view.includes(todo, currentWeek))
    .toSorted((left, right) => left.createdAt - right.createdAt)
}

/** The lane a new todo for `week` lands in. */
export function laneForWeek(week: Week | null, currentWeek: Week): ViewPath {
  const schedule = getSchedule(week, currentWeek)
  return schedule === 'past' ? '/unfinished' : `/${schedule}`
}

export type WeekOption = { value: Week | null; label: string }

/**
 * The weeks a todo can be moved to: backlog, this week and the next three,
 * which may run into the next year. A todo's own week outside that range (a
 * past week, or one planned further ahead) is listed too, in date order, so
 * the select can show it.
 */
export function getWeekOptions(currentWeek: Week, selected: Week | null = null): WeekOption[] {
  const weeks = [0, 1, 2, 3].map((offset) => addWeeks(currentWeek, offset))

  if (selected && !weeks.some((week) => compareWeeks(week, selected) === 0)) {
    weeks.push(selected)
    weeks.sort(compareWeeks)
  }

  return [
    { value: null, label: 'Backlog' },
    ...weeks.map((week) => {
      const label = formatWeek(week, currentWeek)
      return {
        value: week,
        label: compareWeeks(week, currentWeek) === 0 ? `${label} (current)` : label,
      }
    }),
  ]
}
