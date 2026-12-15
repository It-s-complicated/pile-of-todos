// Keeps the app on the deployed version.
//
// A new worker activates as soon as it installs and takes control of open
// windows (skipWaiting and clientsClaim in vite.config.ts), so the update
// flow is: ask for a new worker, and reload once a new worker takes over.
// A reload would lose what is being typed, so a takeover found by the
// background checks waits until no text field has focus or the app is hidden.
//
// Browsers only look for a new worker on a full navigation. An installed app
// on a phone is usually resumed from the background instead, and the router
// navigates without loading pages, so without the checks below an installed
// app keeps its old version until it is reinstalled.

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
const UPDATE_RETRY_MS = 30 * 1000
const MAX_UPDATE_ATTEMPTS = 3
const RELOAD_GUARD_KEY = 'pile-of-todos-stale-reload'
const RELOAD_GUARD_MS = 60 * 1000

let registration: Promise<ServiceWorkerRegistration> | null = null
/** What a new worker taking control does: nothing, reload when idle, or reload now. */
let onTakeover: 'ignore' | 'reload-when-idle' | 'reload-now' = 'ignore'
let updating = false

/** Registers the service worker and checks for new versions. Production only. */
export function registerAppUpdates(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return

  // A first visit's worker taking control is no new version.
  if (navigator.serviceWorker.controller !== null) {
    onTakeover = 'reload-when-idle'
  }

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (onTakeover === 'reload-now') window.location.reload()
    else if (onTakeover === 'reload-when-idle') reloadWhenIdle()
  })

  let lastUpdateCheck = Date.now()

  const registering = navigator.serviceWorker.register('/sw.js', {
    scope: '/',
    // Fetch the worker from the server, not the HTTP cache.
    updateViaCache: 'none',
  })
  registration = registering

  const checkForUpdate = async (): Promise<void> => {
    // Coming back to the app checks at most once a minute.
    if (!navigator.onLine || Date.now() - lastUpdateCheck < 60 * 1000) {
      return
    }
    lastUpdateCheck = Date.now()
    try {
      await (await registering).update()
    } catch {
      // Offline or the server is down: the next check tries again.
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void checkForUpdate()
    }
  })
  window.addEventListener('online', () => void checkForUpdate())
  // For an app that stays open in the foreground.
  setInterval(() => void checkForUpdate(), UPDATE_CHECK_INTERVAL_MS)

  registering.catch(() => {
    // No worker (private mode, unsupported): the app works without one.
    registration = null
  })
}

/**
 * The server runs a newer build than this page (see `isStaleClient`): load it
 * now. Queued changes live in localStorage and are sent by the new version.
 *
 * With a worker, a plain reload would serve the old precached build again, so
 * ask for the new worker; its takeover reloads the page. If its install fails
 * (say an asset of a deploy in progress is missing), ask again a little later.
 */
export async function updateApp(attempt = 1): Promise<void> {
  const current = registration ? await registration.catch(() => null) : null

  if (!current) {
    // No worker: a reload fetches the new build from the server.
    reloadOnce()
    return
  }

  if (updating) return
  updating = true
  // Changes can't be saved until the new version loads: don't wait for typing to stop.
  onTakeover = 'reload-now'

  try {
    await current.update()
    const incoming = current.installing ?? current.waiting

    if (!incoming) {
      // The newest worker already controls the app, but this page loaded
      // before it took over; a reload loads the new build from it.
      reloadOnce()
      return
    }

    if (await activates(incoming)) return
  } catch {
    // The server can't be reached: ask again below.
  } finally {
    updating = false
  }

  if (attempt < MAX_UPDATE_ATTEMPTS) {
    setTimeout(() => void updateApp(attempt + 1), UPDATE_RETRY_MS)
  }
}

/** Whether `worker` becomes the active worker; false when its install fails. */
function activates(worker: ServiceWorker): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = () => {
      if (worker.state === 'installed') {
        // A worker built without skipWaiting waits for this message.
        worker.postMessage({ type: 'SKIP_WAITING' })
      } else if (worker.state === 'activated' || worker.state === 'redundant') {
        worker.removeEventListener('statechange', settle)
        resolve(worker.state === 'activated')
      }
    }

    worker.addEventListener('statechange', settle)
    settle()
  })
}

/** Reloads now, or once no text field has focus or the app is hidden. */
function reloadWhenIdle() {
  const reloadIfIdle = () => {
    if (document.visibilityState !== 'hidden' && isTyping()) return
    document.removeEventListener('focusout', afterFocusMoves)
    document.removeEventListener('visibilitychange', reloadIfIdle)
    window.location.reload()
  }
  // Focus is still moving during focusout; check where it landed.
  const afterFocusMoves = () => setTimeout(reloadIfIdle, 0)

  document.addEventListener('focusout', afterFocusMoves)
  document.addEventListener('visibilitychange', reloadIfIdle)
  reloadIfIdle()
}

function isTyping() {
  const element = document.activeElement
  return (
    element?.matches('input, textarea, select, [contenteditable]:not([contenteditable="false"])') ??
    false
  )
}

/**
 * Reloads at most once a minute, so a server function that was really removed
 * (no newer build to load) can't cause a reload loop.
 */
function reloadOnce() {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0)
    if (Date.now() - last < RELOAD_GUARD_MS) return
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()))
  } catch {
    // Without session storage there is no loop guard: leave the reload to the user.
    return
  }
  window.location.reload()
}
