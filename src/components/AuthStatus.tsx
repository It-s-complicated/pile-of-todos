import { CircleUserRound, KeyRound, LogOut } from '@lucide/solid'
import { Show, createSignal } from 'solid-js'

import { useAuth } from '@/lib/auth'

/**
 * Who is signed in, with Sign in / Sign out. In the "More views" panel, and
 * in place of the composer while signed out.
 */
export default function AuthStatus(props: { class?: string }) {
  const auth = useAuth()
  const signedIn = () => auth.status() === 'signed-in'
  const [status, setStatus] = createSignal<'idle' | 'pending' | 'failed'>('idle')
  const pending = () => status() === 'pending'

  function changeSession() {
    // Both actions navigate away. Stay disabled until the page leaves.
    setStatus('pending')
    const request = signedIn() ? auth.signOut() : auth.signIn()
    void request.catch(() => setStatus('failed'))
  }

  return (
    <div class={['flex flex-col gap-2', props.class]}>
      <div class="flex items-center gap-3 rounded-3xl border border-outline-variant/10 bg-surface-container/80 px-4 py-3 text-left shadow-surface-rest backdrop-blur-xl">
        <div class="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-container-highest text-primary max-sm:hidden">
          <CircleUserRound class="size-5" stroke-width={1.8} aria-hidden="true" />
        </div>

        <div class="min-w-0">
          <p class="text-tiny font-semibold tracking-label-wider text-on-surface-variant uppercase">
            Personal
          </p>
          <p
            class="text-supporting wrap-anywhere text-on-surface sm:truncate"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <Show when={signedIn()} fallback="Sign in to see and plan your tasks">
              Signed in as <span class="text-primary">{auth.displayName()}</span>
            </Show>
          </p>
        </div>

        <button
          type="button"
          class={[
            'ml-auto inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full px-4 py-2 text-caption font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-60',
            signedIn()
              ? 'border border-outline-variant/10 bg-surface-container-highest text-on-surface hover:bg-surface-bright active:scale-[0.98]'
              : 'bg-primary text-on-primary hover:-translate-y-0.5 hover:shadow-primary-lift active:translate-y-0 disabled:hover:translate-y-0 disabled:hover:shadow-none',
          ]}
          disabled={pending()}
          onClick={changeSession}
        >
          <Show
            when={signedIn()}
            fallback={
              <>
                <KeyRound class="size-3.5" stroke-width={2} aria-hidden="true" />
                <span>{pending() ? 'Redirecting...' : 'Sign in'}</span>
              </>
            }
          >
            <LogOut class="size-3.5" stroke-width={2} aria-hidden="true" />
            <span>{pending() ? 'Signing out...' : 'Sign out'}</span>
          </Show>
        </button>
      </div>

      <Show when={status() === 'failed'}>
        <p
          class="rounded-2xl border border-error/20 bg-error-container/20 px-3 py-2 text-caption text-on-error-container"
          role="alert"
        >
          {signedIn()
            ? 'Could not sign out. Are you online?'
            : 'Could not start the sign-in. Are you online?'}
        </p>
      </Show>
    </div>
  )
}
