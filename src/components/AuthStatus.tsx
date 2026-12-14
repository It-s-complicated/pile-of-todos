import { CircleUserRound, KeyRound, LogOut } from '@lucide/solid'
import { Show, createSignal } from 'solid-js'

import { useAuth } from '@/lib/auth'

/**
 * Who is signed in, with Sign in / Sign out. In the "More views" panel, and
 * in place of the composer while signed out.
 */
export default function AuthStatus(props: { class?: string; showDetailsOnMobile?: boolean }) {
  const auth = useAuth()
  const [isWorking, setWorking] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  async function run(action: () => Promise<void>, failure: string) {
    setWorking(true)
    setError(null)
    try {
      // Both end by leaving the page, so the button stays busy on success.
      await action()
    } catch {
      setError(failure)
      setWorking(false)
    }
  }

  return (
    <div class={['flex flex-col gap-2', props.class]}>
      <div class="flex items-center gap-3 rounded-3xl border border-outline-variant/10 bg-surface-container/80 px-4 py-3 text-left shadow-surface-rest backdrop-blur-xl">
        <div class="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-container-highest text-primary max-sm:hidden">
          <CircleUserRound class="size-5" stroke-width={1.8} aria-hidden="true" />
        </div>

        <div
          class={
            props.showDetailsOnMobile ? 'block min-w-0' : 'sr-only min-w-0 sm:not-sr-only sm:block'
          }
        >
          <p class="text-tiny font-semibold tracking-label-wider text-on-surface-variant uppercase">
            Personal
          </p>
          <p
            class="text-supporting wrap-anywhere text-on-surface sm:truncate"
            role="status"
            aria-live="polite"
            aria-atomic="true"
          >
            <Show
              when={auth.status() === 'signed-in'}
              fallback="Sign in to see and plan your tasks"
            >
              Signed in as <span class="text-primary">{auth.displayName()}</span>
            </Show>
          </p>
        </div>

        <Show
          when={auth.status() === 'signed-in'}
          fallback={
            <button
              type="button"
              class="ml-auto inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full bg-primary px-4 py-2 text-caption font-semibold text-on-primary transition-all duration-200 hover:-translate-y-0.5 hover:shadow-primary-lift active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 disabled:hover:shadow-none"
              disabled={isWorking()}
              onClick={() =>
                void run(() => auth.signIn(), 'Could not start the sign-in. Are you online?')
              }
            >
              <KeyRound class="size-3.5" stroke-width={2} aria-hidden="true" />
              <span>{isWorking() ? 'Redirecting...' : 'Sign in'}</span>
            </button>
          }
        >
          <button
            type="button"
            class="ml-auto inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border border-outline-variant/10 bg-surface-container-highest px-4 py-2 text-caption font-semibold text-on-surface transition-all duration-200 hover:bg-surface-bright active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
            disabled={isWorking()}
            onClick={() => void run(() => auth.signOut(), 'Could not sign out. Are you online?')}
          >
            <LogOut class="size-3.5" stroke-width={2} aria-hidden="true" />
            <span>{isWorking() ? 'Signing out...' : 'Sign out'}</span>
          </button>
        </Show>
      </div>

      <Show when={error()}>
        {(message) => (
          <p
            class="rounded-2xl border border-error/20 bg-error-container/20 px-3 py-2 text-caption text-on-error-container"
            role="alert"
          >
            {message()}
          </p>
        )}
      </Show>
    </div>
  )
}
