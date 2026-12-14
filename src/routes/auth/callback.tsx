import { Show, createSignal, onSettled } from 'solid-js'

import { completeSignIn } from '@/lib/auth-api'

/**
 * The sign-in provider (Pocket ID) sends the browser here after the authorize
 * page. A client page, not a server route: the production server answers
 * every navigation with the app shell (see the plan's "client-mode routing
 * trap").
 */
export default function AuthCallback() {
  const [error, setError] = createSignal<string | null>(null)

  onSettled(() => {
    // Read once, not tracked: the page runs the exchange a single time.
    const search = new URLSearchParams(location.search)
    if (search.has('error')) {
      setError('The sign-in was cancelled.')
      return
    }

    completeSignIn(search.get('code') ?? '', search.get('state') ?? '', search.get('iss')).then(
      (result) => {
        // A full load, so the app starts over signed in.
        if (result.ok) location.replace(result.returnTo)
        else setError(result.message)
      },
      () => setError('Could not finish the sign-in. Are you online?'),
    )
  })

  return (
    <div class="rounded-3xl border border-outline-variant/10 bg-surface-container/60 px-5 py-8 text-center shadow-surface-rest sm:px-6 sm:py-10">
      <Show
        when={error()}
        fallback={<p class="text-supporting text-on-surface-variant">Signing you in...</p>}
      >
        {(message) => (
          <div class="space-y-4" role="alert">
            <p class="font-headline text-title font-semibold text-on-surface">Not signed in</p>
            <p class="text-supporting text-on-surface-variant">{message()}</p>
            <a
              href="/current"
              class="inline-flex min-h-10 items-center rounded-full bg-primary px-4 text-caption font-semibold text-on-primary"
            >
              Back to the app
            </a>
          </div>
        )}
      </Show>
    </div>
  )
}
