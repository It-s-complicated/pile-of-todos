import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import {
  getByLabel,
  getBySelector,
  getByText,
  press,
  queryAllByText,
  select,
  tick,
  type,
  waitFor,
} from '@/test/dom'
import type { Me } from '@/lib/auth-api'
import { addWeeks, getCurrentWeek, weekFields, weekKey } from '@/lib/weeks'
import { createFakeTodoServer, serverTodo } from '@/test/fake-todo-server'

const server = vi.hoisted(() => ({
  current: null as ReturnType<typeof createFakeTodoServer> | null,
}))

vi.mock('@/lib/todos-api', () => ({
  fetchTodos: () => server.current!.fetchTodos(),
  saveTodoMutation: (
    intent: Parameters<ReturnType<typeof createFakeTodoServer>['saveTodoMutation']>[0],
  ) => server.current!.saveTodoMutation(intent),
}))

vi.mock('@/lib/auth-api', () => ({
  getMe: () => server.current!.getMe(),
  startSignIn: (returnTo: string) => server.current!.startSignIn(returnTo),
  signOut: async () => {},
}))

const week = getCurrentWeek()
const inWeeks = (weeks: number) => weekFields(addWeeks(week, weeks))
let dispose: (() => void) | undefined

/** Renders the whole app at `url` with a fresh todo store. */
async function mount(url: string) {
  window.history.replaceState(null, '', url)
  // A fresh module graph per test: the todo store is a module singleton.
  vi.resetModules()
  const [{ render }, { default: App }] = await Promise.all([
    import('@solidjs/web'),
    import('./App'),
  ])
  const root = document.createElement('div')
  document.body.append(root)
  dispose = render(() => <App />, root)
}

const url = () => `${location.pathname}${location.search}${location.hash}`
const heading = () => document.querySelector('h1')?.textContent
const todoLabels = () =>
  [...document.querySelectorAll('main li p.text-body')].map((element) => element.textContent)
const newTask = () => getByLabel<HTMLTextAreaElement>('New Task')

async function openLane(label: string) {
  const link = [...document.querySelectorAll<HTMLAnchorElement>('nav a')].find(
    (anchor) => anchor.textContent?.trim() === label,
  )
  if (!link) throw new Error(`No ${label} link`)
  link.click()
  await waitFor(() => expect(location.pathname).toBe(new URL(link.href).pathname))
  await tick()
}

// The first import compiles the whole app; keep that out of the first test's time.
beforeAll(() => import('./App'), 30_000)

beforeEach(() => {
  server.current = createFakeTodoServer()
  localStorage.clear()
})

afterEach(() => {
  dispose?.()
  document.body.innerHTML = ''
})

describe('App', () => {
  it('opens on the current week with the planning lanes and a collapsed More views', async () => {
    await mount('/')

    await waitFor(() => expect(url()).toBe('/current'))
    await waitFor(() => getByText('No tasks for this week'))
    expect(heading()).toBe(`Current Week · ${week.week}`)

    const primary = document.querySelector('nav[aria-label="Weekly planning views"]')!
    expect([...primary.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
      'Backlog',
      'Current',
      'Future',
      'Unfinished',
    ])
    const toggle = getByLabel('Open more views')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById('more-views-panel')).toBeNull()
  })

  it('opens More views with the history lanes and sync status, and closes on Escape', async () => {
    await mount('/current')
    await waitFor(() => getByText('No tasks for this week'))

    getByLabel('Open more views').click()
    await waitFor(() => expect(document.getElementById('more-views-panel')).not.toBeNull())

    const more = document.querySelector('nav[aria-label="More views"]')!
    expect([...more.querySelectorAll('a')].map((link) => link.textContent)).toEqual([
      'Completed',
      'Archived',
    ])
    expect(document.querySelector('[role="status"]')?.textContent).toContain('Synced')

    press(document.body, 'Escape')
    await waitFor(() => expect(document.getElementById('more-views-panel')).toBeNull())
    expect(document.activeElement).toBe(getByLabel('Open more views'))
  })

  it('waits for the session before offering an account action in More views', async () => {
    const session = Promise.withResolvers<Me>()
    server.current!.getMe = () => session.promise
    await mount('/current')
    getByLabel('Open more views').click()
    await waitFor(() => getByText('Archived'))
    expect(queryAllByText('Sign in')).toEqual([])

    session.resolve({ signedIn: true, displayName: 'octocat' })
    await waitFor(() => getByText('Sign out'))
  })

  it('clears a failed sign-out when the cached session expires', async () => {
    localStorage.setItem(
      'pile-of-todos-me',
      JSON.stringify({ signedIn: true, displayName: 'octocat' }),
    )
    const session = Promise.withResolvers<Me>()
    server.current!.getMe = () => session.promise
    await mount('/current')
    const { useAuth } = await import('@/lib/auth')
    const request = Promise.withResolvers<void>()
    vi.spyOn(useAuth(), 'signOut').mockReturnValueOnce(request.promise)
    getByLabel('Open more views').click()
    const signOut = (await waitFor(() => getByText('Sign out'))).closest('button')!
    signOut.focus()
    signOut.click()
    await waitFor(() => expect(signOut.disabled).toBe(true))
    // Browsers can drop focus when the button becomes disabled.
    signOut.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    request.reject(new Error('Offline'))
    await waitFor(() => getByText('Could not sign out. Are you online?'))

    session.resolve({ signedIn: false, displayName: null })
    await waitFor(() => getByText('Signed out'))
    expect(document.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows each todo in its lane', async () => {
    server.current!.todos.push(
      serverTodo('Someday'),
      serverTodo('This week', inWeeks(0)),
      serverTodo('Next week', inWeeks(1)),
      serverTodo('Left over', inWeeks(-1)),
      serverTodo('Done last week', { ...inWeeks(-1), done: true }),
      serverTodo('Put away', { ...inWeeks(0), archived: true }),
      serverTodo('Deleted', { ...inWeeks(0), deletedAt: 1 }),
    )
    await mount('/backlog')

    await waitFor(() => expect(todoLabels()).toEqual(['Someday']))
    await openLane('Current')
    expect(todoLabels()).toEqual(['This week'])
    await openLane('Future')
    expect(todoLabels()).toEqual(['Next week'])
    await openLane('Unfinished')
    expect(todoLabels()).toEqual(['Left over'])

    getByLabel('Open more views').click()
    await waitFor(() => getByText('Completed'))
    await openLane('Completed')
    expect(todoLabels()).toEqual(['Done last week'])
    expect(document.getElementById('more-views-panel')).toBeNull()

    getByLabel('Open more views').click()
    await waitFor(() => getByText('Archived'))
    await openLane('Archived')
    expect(todoLabels()).toEqual(['Put away'])
    expect(heading()).toBe('Archives')
  })

  describe('new task form', () => {
    it('adds to the current week on Enter, then clears and keeps focus', async () => {
      await mount('/backlog')
      await waitFor(() => getByText('Backlog is empty'))

      await type(newTask(), '  Buy oat milk ')
      const weekSelect = await waitFor(() => getByLabel<HTMLSelectElement>('Week'))
      expect(weekSelect.value).toBe(weekKey(week))
      press(newTask(), 'Enter')

      await waitFor(() => expect(url()).toMatch(/^\/current#[\da-f-]{36}$/))
      await waitFor(() => expect(todoLabels()).toEqual(['Buy oat milk']))
      expect(newTask().value).toBe('')
      expect(document.activeElement).toBe(newTask())
      await waitFor(() =>
        expect(server.current!.todos.map((todo) => todo.label)).toEqual(['Buy oat milk']),
      )
    })

    it('adds to the lane of the chosen week', async () => {
      await mount('/current')
      await waitFor(() => getByText('No tasks for this week'))

      await type(newTask(), 'Later')
      await select(await waitFor(() => getByLabel('Week')), weekKey(addWeeks(week, 2)))
      getByText('Add Task').click()

      await waitFor(() => expect(url()).toMatch(/^\/future#/))
      await waitFor(() => expect(todoLabels()).toEqual(['Later']))
    })

    it('keeps Shift+Enter and composing Enter for the text', async () => {
      await mount('/current')
      await waitFor(() => getByText('No tasks for this week'))

      await type(newTask(), 'Line one')
      press(newTask(), 'Enter', { shiftKey: true })
      press(newTask(), 'Enter', { isComposing: true })
      await new Promise((resolve) => setTimeout(resolve, 20))

      expect(server.current!.todos).toEqual([])
      expect(url()).toBe('/current')
      expect(newTask().value).toBe('Line one')
    })

    it('refuses a blank task', async () => {
      await mount('/current')
      await waitFor(() => getByText('No tasks for this week'))

      await type(newTask(), '   ')
      press(newTask(), 'Enter')

      await waitFor(() => getByText('Label cannot be empty'))
      expect(server.current!.todos).toEqual([])

      await type(newTask(), 'Buy oat milk')
      expect(queryAllByText('Label cannot be empty')).toEqual([])
    })

    it('keeps the draft and chosen week when saving fails and allows a retry', async () => {
      await mount('/current')
      await waitFor(() => getByText('No tasks for this week'))
      await type(newTask(), 'Read later')
      await select(getByLabel('Week'), '')
      const { useTodos } = await import('@/lib/todos')
      vi.spyOn(useTodos(), 'createTodo').mockImplementationOnce(() => {
        throw new Error('Storage full')
      })
      press(newTask(), 'Enter')
      await waitFor(() => getByText('Storage full'))
      expect(newTask().value).toBe('Read later')
      expect(getByLabel<HTMLSelectElement>('Week').value).toBe('')

      press(newTask(), 'Enter')
      await waitFor(() => expect(url()).toMatch(/^\/backlog#/))
      expect(queryAllByText('Storage full')).toEqual([])
      expect(todoLabels()).toEqual(['Read later'])
    })

    it('fills in a shared page for the backlog and removes the share parameters', async () => {
      await mount(
        '/backlog?share_title=An%20article&share_url=https%3A%2F%2Fexample.com%2Fa&keep=1',
      )

      await waitFor(() => expect(newTask().value).toBe('An article\n\nhttps://example.com/a'))
      await waitFor(() => expect(url()).toBe('/backlog?keep=1'))
      expect(getByLabel<HTMLSelectElement>('Week').value).toBe('')
      expect(server.current!.todos).toEqual([])

      press(newTask(), 'Enter')
      await waitFor(() => expect(url()).toMatch(/^\/backlog#/))
      await waitFor(() => expect(todoLabels()).toEqual(['An article\n\nhttps://example.com/a']))
    })

    it('focuses the field for the Add task shortcut', async () => {
      await mount('/current?add=1')

      await waitFor(() => expect(document.activeElement).toBe(newTask()))
    })
  })

  describe('todo actions', () => {
    beforeEach(() => {
      server.current!.todos.push(serverTodo('Water plants', inWeeks(0)))
    })

    it('marks a todo complete and incomplete', async () => {
      await mount('/current')
      const checkbox = await waitFor(() => getByLabel('Mark complete: Water plants'))

      checkbox.click()

      await waitFor(() => expect(checkbox.getAttribute('aria-checked')).toBe('true'))
      expect(checkbox.getAttribute('aria-label')).toBe('Mark incomplete: Water plants')
      getByText('Complete')
      await waitFor(() => expect(server.current!.todos[0]?.done).toBe(true))
    })

    it('edits the label with Enter and cancels with Escape', async () => {
      await mount('/current')
      const edit = await waitFor(() => getByLabel('Edit task label: Water plants'))

      edit.click()
      const field = await waitFor(() => getBySelector<HTMLTextAreaElement>('main textarea'))
      expect(document.activeElement).toBe(field)
      expect(edit.isConnected).toBe(false)
      await type(field, 'Water the plants')
      press(field, 'Enter')

      await waitFor(() => expect(todoLabels()).toEqual(['Water the plants']))
      await waitFor(() => expect(server.current!.todos[0]?.label).toBe('Water the plants'))

      getByLabel('Edit task label: Water the plants').click()
      const again = await waitFor(() => getBySelector<HTMLTextAreaElement>('main textarea'))
      await type(again, 'Never mind')
      press(again, 'Escape')

      await waitFor(() => expect(document.querySelector('main textarea')).toBeNull())
      expect(document.activeElement).toBe(getByLabel('Edit task label: Water the plants'))
      expect(todoLabels()).toEqual(['Water the plants'])
    })

    it('keeps the draft across refreshes but drops it if the task is completed elsewhere', async () => {
      await mount('/current')
      const edit = await waitFor(() => getByLabel('Edit task label: Water plants'))
      edit.click()
      const field = await waitFor(() => getBySelector<HTMLTextAreaElement>('main textarea'))
      await type(field, 'Unfinished edit')
      const { useTodos } = await import('@/lib/todos')
      const store = useTodos()
      await store.refresh()
      await tick()
      expect(getBySelector<HTMLTextAreaElement>('main textarea').value).toBe('Unfinished edit')

      server.current!.todos[0]!.done = true
      await store.refresh()
      await waitFor(() => getByText('Complete'))
      expect(todoLabels()).toEqual(['Water plants'])
      expect(document.querySelector('main textarea')).toBeNull()

      getByLabel('Mark incomplete: Water plants').click()
      await waitFor(() => getByText('Edit'))
      expect(todoLabels()).toEqual(['Water plants'])
    })

    it('saves on blur without taking focus back', async () => {
      await mount('/current')
      const edit = await waitFor(() => getByLabel('Edit task label: Water plants'))
      edit.click()
      const field = await waitFor(() => getBySelector<HTMLTextAreaElement>('main textarea'))
      await type(field, 'Water the plants')
      newTask().focus()

      await waitFor(() => expect(todoLabels()).toEqual(['Water the plants']))
      expect(document.activeElement).toBe(newTask())
    })

    it('moves a todo to another week', async () => {
      await mount('/current')
      const move = await waitFor(() => getByLabel<HTMLSelectElement>('Move task: Water plants'))

      await select(move, '')

      await waitFor(() => getByText('No tasks for this week'))
      await openLane('Backlog')
      expect(todoLabels()).toEqual(['Water plants'])
    })

    it('archives a todo', async () => {
      await mount('/current')
      const archive = await waitFor(() => getByLabel('Archive: Water plants'))

      archive.click()

      await waitFor(() => getByText('No tasks for this week'))
      await waitFor(() => expect(server.current!.todos[0]?.archived).toBe(true))
    })

    it('shows a refused change as a sync error that can be dismissed', async () => {
      await mount('/current')
      const checkbox = await waitFor(() => getByLabel('Mark complete: Water plants'))
      server.current!.refuseNext = 'Todo was not found'

      checkbox.click()

      const alert = await waitFor(() => getBySelector('[role="alert"]'))
      expect(alert.textContent).toContain('Sync error')
      expect(alert.textContent).toContain('A change was not saved: Todo was not found')
      // The refused change is dropped, so the todo shows the server's state again.
      await waitFor(() => expect(getByLabel('Mark complete: Water plants')).toBeTruthy())

      getByText('Dismiss').click()
      await waitFor(() => expect(document.querySelector('[role="alert"]')).toBeNull())
      expect(queryAllByText('Sync error')).toEqual([])
    })
  })

  describe('signed out', () => {
    beforeEach(() => {
      server.current!.signedIn = false
      server.current!.todos.push(serverTodo('Water plants', inWeeks(0)))
    })

    it('shows the sign-in prompt in place of the lanes and the composer', async () => {
      await mount('/current')

      await waitFor(() => getByText('Signed out'))
      expect(todoLabels()).toEqual([])
      expect(document.querySelector('textarea')).toBeNull()
      expect(getByText('Sign in to see and plan your tasks')).toBeTruthy()
    })

    it('keeps a shared page through the sign-in', async () => {
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
      await mount('/backlog?share_title=An%20article&share_url=https%3A%2F%2Fexample.com%2Fa')
      await waitFor(() => getByText('Signed out'))

      getByText('Sign in').click()

      await waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://auth.example.test/authorize'),
      )
      expect(server.current!.signInRequests).toEqual([
        '/backlog?share_title=An%20article&share_url=https%3A%2F%2Fexample.com%2Fa',
      ])
      assign.mockRestore()
    })

    it('disables sign-in until redirect and clears a previous failure on retry', async () => {
      const retry = Promise.withResolvers<string>()
      const signIn = vi
        .spyOn(server.current!, 'startSignIn')
        .mockRejectedValueOnce(new Error('Offline'))
        .mockReturnValueOnce(retry.promise)
      const assign = vi.spyOn(window.location, 'assign').mockImplementation(() => {})
      try {
        await mount('/current')
        const button = (await waitFor(() => getByText('Sign in'))).closest('button')!
        button.click()
        await waitFor(() => getByText('Could not start the sign-in. Are you online?'))
        expect(button.disabled).toBe(false)

        button.click()
        await waitFor(() => getByText('Redirecting...'))
        expect(document.querySelector('[role="alert"]')).toBeNull()
        expect(button.disabled).toBe(true)
        button.click()
        expect(signIn).toHaveBeenCalledTimes(2)
        retry.resolve('https://auth.example.test/authorize')
        await waitFor(() => expect(assign).toHaveBeenCalled())
        expect(button.disabled).toBe(true)
      } finally {
        assign.mockRestore()
      }
    })

    it('shows a session the server ended as signed out, not as an error', async () => {
      // This browser was signed in before; the server has since ended the session.
      localStorage.setItem(
        'pile-of-todos-me',
        JSON.stringify({ signedIn: true, displayName: 'octocat' }),
      )
      await mount('/current')

      await waitFor(() => getByText('Signed out'))
      getByLabel('Open more views').click()
      await waitFor(() =>
        expect(document.querySelector('[role="status"]')?.textContent).toContain('Signed out'),
      )
      expect(document.querySelector('[role="alert"]')).toBeNull()
      expect(localStorage.getItem('pile-of-todos-me')).toBeNull()
    })
  })
})
