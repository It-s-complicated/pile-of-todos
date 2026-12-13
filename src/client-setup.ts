// Runs before the app mounts (start.clientSetup in vite.config.ts).
//
// The generated worker activates itself as soon as it installs
// (registerType: 'autoUpdate'), so registering it and reloading once a new
// worker takes over is all the update flow needs.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const hadController = navigator.serviceWorker.controller !== null

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) {
      window.location.reload()
    }
  })

  void navigator.serviceWorker.register('/sw.js', { scope: '/' })
}
