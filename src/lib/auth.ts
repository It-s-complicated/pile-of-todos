import { createSignal } from 'solid-js'

import { getMe, signOut, startGithubSignIn, type Me } from '@/lib/auth-api'

/** The last answer from `getMe`, so the app opens signed in while offline. */
const ME_STORAGE_KEY = 'pile-of-todos-me'
const SIGNED_OUT: Me = { signedIn: false, displayName: null }

export type AuthStatus = 'unknown' | 'signed-in' | 'signed-out'

function readCachedMe(): Me | null {
  try {
    const stored = JSON.parse(localStorage.getItem(ME_STORAGE_KEY) ?? 'null') as Me | null
    return stored?.signedIn === true && typeof stored.displayName === 'string' ? stored : null
  } catch {
    return null
  }
}

function cacheMe(me: Me) {
  try {
    if (me.signedIn) localStorage.setItem(ME_STORAGE_KEY, JSON.stringify(me))
    else localStorage.removeItem(ME_STORAGE_KEY)
  } catch {
    // Only costs the offline start.
  }
}

function createAuth() {
  // `current` mirrors the signal for plain (untracked) reads.
  let current = readCachedMe()
  const [me, setMe] = createSignal<Me | null>(current)
  const signedInListeners = new Set<() => void>()

  function update(next: Me) {
    const wasSignedIn = current?.signedIn === true
    current = next
    setMe(next)
    cacheMe(next)
    if (next.signedIn && !wasSignedIn) {
      for (const listener of signedInListeners) listener()
    }
  }

  // After the current render: `update` writes a signal.
  queueMicrotask(() => {
    getMe().then(update, () => {
      // Offline or unreachable: keep trusting the cached answer.
    })
  })

  return {
    status: (): AuthStatus => {
      const value = me()
      return value === null ? 'unknown' : value.signedIn ? 'signed-in' : 'signed-out'
    },
    displayName: () => me()?.displayName ?? null,

    /**
     * Runs `listener` once this browser is signed in: at once if it already
     * is (or was, offline), otherwise when the server says so.
     */
    whenSignedIn(listener: () => void) {
      if (current?.signedIn) {
        listener()
        return
      }
      const once = () => {
        signedInListeners.delete(once)
        listener()
      }
      signedInListeners.add(once)
    },

    /** The server ended the session (a 401). */
    markSignedOut: () => update(SIGNED_OUT),

    /**
     * Goes to GitHub, which comes back to /auth/callback and then here, so a
     * shared page keeps its parameters. Without a GitHub app (`vp dev`) the
     * server signs in at once and this reloads the page.
     */
    async signIn() {
      const target = new URL(
        await startGithubSignIn(`${location.pathname}${location.search}${location.hash}`),
        location.href,
      )
      if (target.origin !== location.origin) {
        location.assign(target.href)
        return
      }
      // Signed in already: reload at the return path. Assigning a URL that
      // differs only in its #hash would just scroll.
      history.replaceState(null, '', target.href)
      location.reload()
    },

    async signOut() {
      await signOut()
      cacheMe(SIGNED_OUT)
      // A fresh page drops the loaded todos and the open event stream.
      location.assign('/current')
    },
  }
}

let auth: ReturnType<typeof createAuth> | undefined

/** Who is signed in, shared by every component. Browser only. */
export function useAuth() {
  auth ??= createAuth()
  return auth
}
