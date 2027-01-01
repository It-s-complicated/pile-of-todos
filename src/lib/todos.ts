import { createSignal, createStore, reconcile } from 'solid-js'

import { getCurrentDeviceId, type Todo } from '@/db/collections'
import { updateApp } from '@/lib/app-update'
import { useAuth } from '@/lib/auth'
import { connectLiveUpdates } from '@/lib/live-updates'
import { createOfflineTodoMutationQueue } from '@/lib/offline-todo-mutation-queue'
import { getSyncSummary } from '@/lib/sync-status'
import { createTodoStore } from '@/lib/todo-store'
import { fetchTodos, saveTodoMutation } from '@/lib/todos-api'

function createTodos() {
  const auth = useAuth()
  const store = createTodoStore({
    deviceId: getCurrentDeviceId,
    fetchTodos,
    isOnline: () => navigator.onLine,
    onStaleClient: () => void updateApp(),
    onUnauthorized: () => stop(),
    queue: createOfflineTodoMutationQueue(),
    sendMutation: saveTodoMutation,
  })
  const initial = store.getState()
  const [state, setState] = createSignal(initial)
  const [todos, setTodos] = createStore<Todo[]>(initial.todos)
  const [isLoaded, setLoaded] = createSignal(initial.confirmedSource !== 'none')
  const [isOnline, setOnline] = createSignal(navigator.onLine)

  store.subscribe((next) => {
    setState(next)
    setTodos((draft) => {
      reconcile(next.todos, 'id')(draft)
    })
    setLoaded(next.confirmedSource !== 'none')
  })
  let started = false
  let live: ReturnType<typeof connectLiveUpdates> | null = null

  // Loading, sending and listening wait for a session; signed out, the
  // server would refuse them all. Queued changes stay queued meanwhile.
  function start() {
    started = true
    // Not in component tests: happy-dom has no EventSource.
    if (typeof EventSource !== 'undefined') {
      live = connectLiveUpdates({ onChange: () => void store.refresh() })
    }
    // After the current render: the store writes signals as it loads.
    queueMicrotask(() => void store.start())
  }

  /** The server ended the session: stop listening until signed in again. */
  function stop() {
    auth.markSignedOut()
    if (!started) return
    started = false
    live?.close()
    live = null
    auth.whenSignedIn(start)
  }

  auth.whenSignedIn(start)

  window.addEventListener('online', () => {
    setOnline(true)
    if (!started) return
    store.handleOnline()
    live?.reconnect()
  })
  window.addEventListener('offline', () => {
    setOnline(false)
    store.handleOffline()
  })
  // A phone may have slept with the app in the background; events sent
  // meanwhile were missed.
  document.addEventListener('visibilitychange', () => {
    if (!started || document.visibilityState !== 'visible') return
    live?.reconnect()
    void store.refresh()
  })

  return {
    /** Todos with pending changes applied, including deleted and archived ones. */
    todos: () => todos,
    /** False until a list has been loaded from the server or this device's cache. */
    isLoaded,
    isOnline,
    sync: () => getSyncSummary(state(), isOnline()),
    createTodo: store.createTodo,
    updateTodo: store.updateTodo,
    deleteTodo: store.deleteTodo,
    restoreTodo: store.restoreTodo,
    retrySync: store.retry,
    dismissSyncError: store.dismissError,
    refresh: store.refresh,
  }
}

let todos: ReturnType<typeof createTodos> | undefined

/** The app's todo data, shared by every component. Browser only. */
export function useTodos() {
  todos ??= createTodos()
  return todos
}
