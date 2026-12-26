import { useLocation } from '@solidjs/router'
import { Menu, X } from '@lucide/solid'
import { For, Match, Show, Switch, createMemo, createSignal, flush, onSettled } from 'solid-js'
import type { JSX } from '@solidjs/web'

import { useAuth } from '@/lib/auth'
import { useTodos } from '@/lib/todos'
import { findView, getView, moreViews, primaryViews } from '@/lib/views'
import { getCurrentWeek } from '@/lib/weeks'

import AuthStatus from './AuthStatus'
import Logo from './Logo'
import NewTodoForm from './NewTodoForm'
import SyncStatus from './SyncStatus'

const MENU_PANEL_ID = 'more-views-panel'

/** Header, lane title, sync error and composer around the routed lane. */
export default function AppShell(props: { children?: JSX.Element }) {
  const auth = useAuth()
  const store = useTodos()
  const location = useLocation()
  // The OAuth callback page: no lane title, composer or sign-in prompt.
  const isAuthPage = () => location.pathname.startsWith('/auth/')
  const currentWeek = getCurrentWeek()
  const view = createMemo(() => findView(location.pathname) ?? getView('/backlog'))
  const [isMenuOpen, setMenuOpen] = createSignal(false)
  let menuToggle: HTMLButtonElement | undefined
  let menuPanel: HTMLDivElement | undefined

  function closeMenu(restoreFocus = true) {
    if (!isMenuOpen()) return

    setMenuOpen(false)
    if (restoreFocus) {
      flush()
      menuToggle?.focus()
    }
  }

  function toggleMenu() {
    if (isMenuOpen()) {
      closeMenu()
      return
    }

    setMenuOpen(true)
    flush()
    menuPanel?.querySelector<HTMLElement>('a, button')?.focus()
  }

  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    // Links in the panel close it on click; back and forward close it here.
    const onPopState = () => setMenuOpen(false)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('popstate', onPopState)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('popstate', onPopState)
    }
  })

  return (
    <div class="flex min-h-dvh flex-col text-on-surface">
      <header class="sticky top-0 z-50 border-b border-outline-variant/10 bg-surface/80 backdrop-blur-2xl">
        <div class="mx-auto flex max-w-screen-2xl flex-nowrap items-center gap-2 px-3 py-2 sm:gap-3 sm:px-5 lg:px-6">
          <Logo />

          <button
            ref={(element) => {
              menuToggle = element
            }}
            type="button"
            class="order-3 inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border border-outline-variant/10 bg-surface-container/80 px-3 text-on-surface shadow-surface-rest transition-all duration-200 hover:bg-surface-container-highest active:scale-[0.98]"
            aria-controls={MENU_PANEL_ID}
            aria-expanded={isMenuOpen() ? 'true' : 'false'}
            aria-label={isMenuOpen() ? 'Close more views' : 'Open more views'}
            onClick={toggleMenu}
          >
            <span class="hidden text-control font-semibold sm:inline">More views</span>
            <Show when={isMenuOpen()} fallback={<Menu class="size-4.5" stroke-width={2.2} />}>
              <X class="size-4.5" stroke-width={2.2} />
            </Show>
          </button>

          <nav
            class="order-2 flex min-w-0 flex-1 scrollbar-none items-center overflow-x-auto rounded-3xl border border-outline-variant/10 bg-surface-container-low/70 p-1 [-ms-overflow-style:none] sm:justify-center sm:gap-1 sm:bg-transparent sm:p-0 [&::-webkit-scrollbar]:hidden"
            aria-label="Weekly planning views"
          >
            <For each={primaryViews}>
              {(item) => (
                <a
                  href={item.path}
                  class="group relative flex min-h-10 flex-auto items-center justify-center rounded-2xl px-1 text-center text-caption font-medium text-on-surface-variant transition-all duration-200 hover:bg-surface-container hover:text-primary active:scale-[0.98] aria-[current=page]:bg-primary/10 aria-[current=page]:font-semibold aria-[current=page]:text-primary sm:min-h-9 sm:flex-none sm:rounded-lg sm:px-3 sm:text-control sm:aria-[current=page]:bg-transparent"
                >
                  <span>{item.label}</span>
                  <span
                    aria-hidden="true"
                    class="absolute inset-x-3 bottom-0 hidden h-px bg-primary sm:group-aria-[current=page]:block"
                  />
                </a>
              )}
            </For>
          </nav>
        </div>

        <Show when={isMenuOpen()}>
          <div
            ref={(element) => {
              menuPanel = element
            }}
            id={MENU_PANEL_ID}
            class="animate-menu-in absolute inset-x-0 top-full max-h-[calc(100dvh-100%)] overflow-y-auto overscroll-contain"
            onFocusOut={(event) => {
              const next = event.relatedTarget
              if (next instanceof Node && event.currentTarget.contains(next)) return
              // Disabling a busy button can blur it. Keep its feedback visible.
              if (!next && event.target instanceof HTMLButtonElement && event.target.disabled)
                return
              closeMenu(false)
            }}
          >
            <div class="mx-auto flex max-w-screen-2xl justify-end px-3 pb-4 sm:px-5 lg:px-6">
              <div class="w-full space-y-4 rounded-3xl border border-outline-variant/10 bg-surface/95 p-4 shadow-overlay md:max-w-md">
                <div class="space-y-2">
                  <p class="text-tiny font-semibold tracking-label-wide text-on-surface-variant uppercase">
                    More views
                  </p>
                  <p class="max-w-[46ch] text-supporting text-on-surface-variant">
                    Completed and archived lanes are quieter history views.
                  </p>
                  <nav class="grid gap-2 sm:grid-cols-2 md:grid-cols-1" aria-label="More views">
                    <For each={moreViews}>
                      {(item) => (
                        <a
                          href={item.path}
                          onClick={() => closeMenu(false)}
                          class="flex min-h-11 items-center rounded-2xl border border-outline-variant/10 bg-surface-container/60 px-3 py-3 text-control font-semibold text-on-surface-variant transition-all duration-200 hover:text-primary active:scale-[0.99] aria-[current=page]:border-primary/20 aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary"
                        >
                          {item.label}
                        </a>
                      )}
                    </For>
                  </nav>
                </div>

                <div class="space-y-3 border-t border-outline-variant/10 pt-4">
                  <SyncStatus />
                  <Show keyed when={auth.status() !== 'unknown' && auth.status()}>
                    <AuthStatus />
                  </Show>
                </div>
              </div>
            </div>
          </div>
        </Show>
      </header>

      <Show when={isMenuOpen()}>
        <div
          aria-hidden="true"
          class="fixed inset-0 z-40 bg-surface/20 backdrop-blur-[1px]"
          onClick={() => closeMenu()}
        />
      </Show>

      <main class="mx-auto w-full max-w-3xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-0">
        <Show when={!isAuthPage()}>
          <section class="mb-6 sm:mb-7">
            <h1 class="font-headline text-headline font-extrabold tracking-tight text-on-surface trim-both-cap-alphabetic sm:text-display">
              {view().title(currentWeek)}
            </h1>
            <p class="mt-3 max-w-[62ch] text-supporting text-on-surface-variant">
              {view().subtitle(currentWeek)}
            </p>
          </section>
        </Show>

        {props.children}

        <Show when={store.sync().message}>
          {(message) => (
            <section
              class="mt-8 flex items-start justify-between gap-3 rounded-2xl border border-error/20 bg-error-container/25 px-4 py-3 text-supporting text-on-error-container"
              role="alert"
            >
              <div>
                <p class="text-tiny font-semibold tracking-label-wide text-error uppercase">
                  Sync error
                </p>
                <p class="mt-1 text-caption">{message()}</p>
              </div>
              <Show when={store.sync().degraded === 'rejected'}>
                <button
                  type="button"
                  class="min-h-8 shrink-0 rounded-full px-2.5 text-tiny font-semibold tracking-label-wide uppercase hover:bg-error-container/40"
                  onClick={() => store.dismissSyncError()}
                >
                  Dismiss
                </button>
              </Show>
            </section>
          )}
        </Show>
      </main>

      <Show when={!isAuthPage()}>
        <Switch>
          <Match when={auth.status() === 'signed-in'}>
            <NewTodoForm currentWeek={currentWeek} />
          </Match>
          <Match when={auth.status() === 'signed-out'}>
            <AuthStatus class="sticky bottom-3 z-30 mx-auto mb-3 w-[min(100%-1rem,48rem)] sm:bottom-4 sm:mb-4" />
          </Match>
        </Switch>
      </Show>
    </div>
  )
}
