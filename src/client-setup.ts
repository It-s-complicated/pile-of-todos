// Runs before the app mounts (start.clientSetup in vite.config.ts).
//
// The generated worker activates itself as soon as it installs
// (registerType: 'autoUpdate'), so the update flow is: ask for a new worker,
// and reload once a new worker takes over.
//
// Browsers only look for a new worker on a full navigation. An installed app
// on a phone is usually resumed from the background instead, and the router
// navigates without loading pages, so without the checks below an installed
// app keeps its old version until it is reinstalled.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const hadController = navigator.serviceWorker.controller !== null

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) {
      window.location.reload()
    }
  })

  const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
  let lastUpdateCheck = Date.now()

  const registration = navigator.serviceWorker.register('/sw.js', {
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
      await (await registration).update()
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

  void registration.catch(() => {
    // No worker (private mode, unsupported): the app works without one.
  })
}
