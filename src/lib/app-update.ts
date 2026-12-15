// Keeps the app on the deployed version.
//
// The generated worker activates itself as soon as it installs
// (registerType: 'autoUpdate'), so the update flow is: ask for a new worker,
// and reload once a new worker takes over.
//
// Browsers only look for a new worker on a full navigation. An installed app
// on a phone is usually resumed from the background instead, and the router
// navigates without loading pages, so without the checks below an installed
// app keeps its old version until it is reinstalled.

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
const RELOAD_GUARD_KEY = 'pile-of-todos-stale-reload'
const RELOAD_GUARD_MS = 60 * 1000

let registration: Promise<ServiceWorkerRegistration> | null = null
let reloadOnTakeover = false

/** Registers the service worker and checks for new versions. Production only. */
export function registerAppUpdates(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return

  // A first visit's worker taking control is no new version.
  reloadOnTakeover = navigator.serviceWorker.controller !== null

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadOnTakeover) {
      window.location.reload()
    }
  })

  let lastUpdateCheck = Date.now()

  registration = navigator.serviceWorker.register('/sw.js', {
    scope: '/',
    // Fetch the worker from the server, not the HTTP cache.
    updateViaCache: 'none',
  })

  const checkForUpdate = async (): Promise<void> => {
    // Coming back to the app checks at most once a minute.
    if (!navigator.onLine || Date.now() - lastUpdateCheck < 60 * 1000) {
      return
    }
    lastUpdateCheck = Date.now()
    try {
      await (await registration!).update()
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

  registration.catch(() => {
    // No worker (private mode, unsupported): the app works without one.
    registration = null
  })
}

/**
 * The server runs a newer build than this tab (see `isStaleClient`): load it
 * now. Queued changes live in localStorage and are sent by the new version.
 *
 * With a worker, a plain reload would serve the old precached build again, so
 * ask for the new worker; its takeover reloads the page. Without one, a
 * reload fetches the new build, at most once a minute so a function that was
 * really removed can't cause a reload loop.
 */
export async function updateApp(): Promise<void> {
  if (registration) {
    reloadOnTakeover = true
    try {
      await (await registration).update()
      return
    } catch {
      // No worker after all, or the server is unreachable: try a reload.
    }
  }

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
