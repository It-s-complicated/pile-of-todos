---
status: historical
updated: 2026-11-22
---

# Coolify + SQLite + SolidJS 2 Migration Plan

> Historical plan. For current sign-in and sync behavior, see the [README](../../README.md).
>
> Original decisions: SolidJS 2 for the UI **and** the server (`@solidjs/vite-plugin`
> start mode, client rendering), SQLite via `node:sqlite`, GitHub OAuth in
> production, no secrets locally, TanStack DB and Supabase removed. Findings
> marked **(spike)** were verified on 2026-11-22 against a throwaway Solid 2
> template build; everything else is from the docs and still needs to be proven
> in Phase 1.

## Goal

Rebuild Pile of Todos, a personal single-user app, as one self-hosted Coolify
application on SolidJS 2 and SQLite, and make it run locally with **no secrets
and no `.env` file**. Keep it small: no ceremony beyond what one person using
it on a few devices needs.

| | Domain | Reachable from |
| --- | --- | --- |
| Today | `todos.einzelmensch.de` (Netlify + Supabase) | Internet |
| After | `todos.homelab.einzelmensch.de` (Coolify) | Devices in the tailnet only |

Keep:

- GitHub sign-in in production.
- Live cross-device updates.
- Offline editing through a durable mutation queue with an optimistic overlay.
- The PWA: install, offline shell, Android share target, "Add task" shortcut.
- The existing look (Tailwind, fonts, design tokens) and the six list views.

Drop:

- Vue, Vue Router, `@tanstack/vue-db`, `@supabase-labs/tanstack-db`,
  `@supabase/supabase-js`, `pg`, `@netlify/vite-plugin`, the adapter patch.
- Supabase Auth, PostgREST, Realtime, RPCs, RLS, roles, the auth hook, and the
  11 Supabase SQL migrations.
- Multi-user support. The app has exactly one owner.
- Data-migration ceremony. Existing todos are copied once; the Supabase user is
  not preserved.

## Constraints

- Single user, single server process, single SQLite file.
- `vp dev` alone starts the full app (UI, server functions, API routes) with
  zero configuration.
- Production secrets live only in Coolify environment variables.
- Node 26 (built-in `node:sqlite`, native TypeScript type stripping).
- Prefer framework primitives and small own code over extra dependencies.

## Platform status (2026-11-22)

| Package | Version | Notes |
| --- | --- | --- |
| `solid-js`, `@solidjs/web` | 2.0.3 | Stable since 2026-11-16 |
| `@solidjs/vite-plugin` | 3.0.1 | Replaces `vite-plugin-solid`; start mode replaces SolidStart. **Client start mode and server functions are labelled experimental.** Peers: Vite 8/9 |
| `@solidjs/router` | 2.0.1 | Requires Solid 2. New API (`createRouter`, `query`, `formAction`, `@solidjs/router/fs` file routes) |
| `filesystem-routing` | 0.5.0 | File routes + API routes (`httpMethods`, `createAPIHandler`) |
| `@lucide/solid` | 1.77.0 | Solid 2 icons. **(spike)** `lucide-solid` imports `solid-js/web` and fails the build |
| `@solidjs/testing-library` | 1.0.0-rc.2 | Pre-release |
| `@solidjs/start` | 2.2.3 | Runs on Solid 1 only. **Not used** |
| `@tanstack/solid-db` | 1.0.0-rc.1.5 | Peers `solid-js ^1.9`. **Not used** |
| `vite-plugin-pwa` | 2.0.0 | Works with start mode, with a workaround (see [PWA](#pwa-and-service-worker)) |

## Chosen architecture

| Concern | Before | After |
| --- | --- | --- |
| Hosting | Netlify + Supabase | One Coolify application |
| UI | Vue 3 SFCs + Vue Router (`vue-router/vite` file routes) | Solid 2 TSX + `@solidjs/router` 2 (`filesystem-routing` file routes) |
| Rendering | SPA | Start mode, client rendering (`start: {...}`, `ssr: false`): prerendered shell, `render()` on the client |
| Server | none | Start mode Node server: `node dist/server/node.js` (`start.nodeServer: true`) |
| Reads | TanStack DB collection over PostgREST | `GET` server function `fetchTodos()` reading SQLite, owned by a plain-TS store with a localStorage copy for offline starts |
| Writes | `apply_todo_mutation` RPC | `"use server"` function `sendTodoMutation(intent)` |
| Write idempotency | `todo_mutation_ledger` | `applied_mutations` table |
| Live updates | Supabase Realtime | API route `GET /api/events` (SSE) + in-process event bus; client calls the store's `refresh()` |
| Optimistic UI | Overlay merged over the TanStack DB collection | Same overlay merge (`todo-read-model-overlay.ts`) inside the store |
| Offline writes | Durable localStorage queue | Same queue (`offline-todo-mutation-queue.ts`), flushed through the server function |
| Database | Supabase Postgres | SQLite file on a Coolify volume, `node:sqlite` + Drizzle `node-sqlite` driver |
| Migrations | `drizzle-kit migrate` against Supabase | Drizzle migrator at server startup, backup first |
| Auth | Supabase Auth + GitHub + allowlist table + hook | GitHub OAuth with `fetch` (no library), DB-backed sessions, `ALLOWED_GITHUB_USER_ID`; dev shortcut locally |
| Env | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_DEVICE_ID` | Locally none. Production: `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_USER_ID` via the plugin's typed `env.ts` |

### Why Solid's own primitives are enough

The app's data needs are one list of todos (tens to hundreds of rows), six
filtered views, and a write path. TanStack DB was used for exactly one
collection and one live query (`src/db/confirmed-todos.ts`,
`src/composables/useTodoReadModel.ts`); the optimistic overlay is already 23
lines of plain TypeScript. In Solid 2:

- A `GET` server function loads the list. A plain-TS store
  (`src/lib/todo-store.ts`) owns it, merges the queue overlay, and keeps a
  copy in localStorage so the app starts offline. A Solid signal mirrors the
  store (`src/lib/todos.ts`).
- Views are `createMemo` filters over the merged list.
- The store's `refresh()` refetches after a write or a live-update event.

Updated in Phase 2: router `query()` and `revalidate()` were dropped for the
todo list. `revalidate()` returns nothing, so the store could not tell when
fresh data had arrived, and clearing the overlay safely depends on exactly
that. Owning the fetch also gives an instant start from the cached list.

Solid 2's `action` / `createOptimisticStore` are **not** used for writes: their
optimistic values live in memory and are discarded when the action settles, so
an offline edit would be lost. The durable queue stays our own code.

### Request flow

1. The browser applies an edit optimistically and stores it in the durable
   queue (unchanged).
2. When online, the store calls the `sendTodoMutation(intent)`
   server function (`POST /_server`, same-origin protected by `@solidjs/web`).
3. The server inserts the mutation ID into `applied_mutations` and applies the
   change in one SQLite transaction. A replayed mutation ID returns the
   original result without re-applying.
4. After commit the server emits `todos-changed` on an in-process event bus;
   every open `GET /api/events` stream forwards it.
5. Each browser refetches the list. The writing browser removes accepted
   queue entries only after a refetch that started after they were accepted
   succeeds (same contract as the old `refreshConfirmedTodos()`).
6. On stream reconnect, tab focus, and coming back online, the browser
   refetches, so missed events don't matter.

## Data model

SQLite, managed by Drizzle (`dialect: 'sqlite'`).

```text
todos
  id            text primary key        -- UUID from the client
  label         text not null           -- 1..500 chars, enforced in the server function
  week_year     integer null            -- ISO week-numbering year; null together with
  week_number   integer null            -- week_number for the backlog (CHECK constraint)
  done          integer not null        -- boolean
  archived      integer not null        -- boolean
  created_at    integer not null        -- epoch ms
  updated_at    integer not null        -- epoch ms
  deleted_at    integer null            -- epoch ms, soft delete
  device_id     text null

applied_mutations
  mutation_id   text primary key
  todo_id       text not null
  applied_at    integer not null

sessions
  token_hash    text primary key        -- sha256 of the cookie token
  display_name  text not null           -- GitHub login, or "Local"
  created_at    integer not null
  expires_at    integer not null

oauth_states
  state_hash    text primary key        -- sha256 of the OAuth state
  return_to     text not null
  expires_at    integer not null        -- 10 minutes
```

No `user_id` column: there is one owner. Soft deletes stay because the client's
delete path and overlay depend on `deleted_at`.

## Server surface

### Server functions (`src/server/*.ts`, `"use server"`)

| Function | Purpose |
| --- | --- |
| `fetchTodos()` (`GET`) | All todos, including soft-deleted rows |
| `sendTodoMutation(intent)` | Validates and applies the existing `TodoMutationIntent`; returns `{ ok: true, mutationId, todoId }`, or `{ ok: false, code, message }` when refused (`invalid`, `not-found`) |
| `getMe()` (`query(..., 'me')`) | `{ signedIn, displayName }` |
| `startGithubSignIn(returnTo)` | Stores a hashed `state` + validated `returnTo`, returns the GitHub authorize URL |
| `completeGithubSignIn(code, state)` | Checks `state`, exchanges the code, checks `ALLOWED_GITHUB_USER_ID`, creates a session, returns `returnTo` |
| `signOut()` | Deletes the session and clears the cookie |

Every function except `getMe`, `startGithubSignIn`, and `completeGithubSignIn`
requires a valid session and throws a typed `Unauthorized` error otherwise.

### API routes (`src/routes/api/*.ts`, `createAPIHandler` middleware)

| Route | Purpose |
| --- | --- |
| `GET /api/events` | SSE: `todos-changed` events plus a heartbeat comment every 20 s. **(spike)** streams correctly in dev and in `node dist/server/node.js` |
| `GET /api/health` | `200` once migrations have run (Coolify health check) |

API routes are only reached by `fetch`/`EventSource` requests, never by page
navigations (see the next section).

### Client-mode routing trap (spike)

In the production Node server, client start mode serves `index.html` for
**every** `GET` whose `Accept` header contains `text/html` and that is not a
static file, before the request reaches middleware or API routes
(`createListener` in `dist/server/node.js`). In `vite dev` the same request
reaches the API route. A browser navigation to `/auth/github/callback` would
therefore work locally and silently break in production.

Design rule: **nothing the browser navigates to is a server route.** The GitHub
callback is a normal client page (`src/routes/auth/callback.tsx`) that calls
the `completeGithubSignIn` server function. The fallback for anything that must
be a navigable server route is a ~10-line custom Node entry that sends that
path prefix to `createListener({ static: false })`; it is not needed for this
plan.

### Error mapping for the queue

The server function rejects with typed errors; the client maps them to the
existing `TodoRemoteWriteError` kinds:

| Error | Client kind |
| --- | --- |
| `Unauthorized` | `auth` (shows **Re-auth required**, keeps the queue) |
| `TodoNotFound` | `not-found` |
| network failure, timeout, anything else | `retryable` (matches today) |

Validation mirrors `0010_allow_shared_task_text.sql` (label 1–500 chars after
trim, epoch-millisecond timestamps in range, required fields per kind) using
the existing Valibot schemas.

## Authentication

- **Production:** GitHub OAuth app; Coolify env vars `GITHUB_CLIENT_ID`,
  `GITHUB_CLIENT_SECRET`, `ALLOWED_GITHUB_USER_ID` (numeric, not secret),
  declared as optional server vars in `env.ts`. The server builds the
  authorize URL and exchanges the code with plain `fetch` (two requests; no
  `arctic`), fetches `GET https://api.github.com/user` and rejects any other
  ID.
- **Flow:** the **Sign in** button calls `startGithubSignIn(location.pathname +
  location.search)` and sets `location.href` to the returned URL. GitHub
  redirects to `/auth/callback?code&state`, a client page that calls
  `completeGithubSignIn(code, state)`, then navigates to the returned path. The
  Android share flow keeps its share parameters this way.
- **Local:** when `GITHUB_CLIENT_ID` is unset and `NODE_ENV !== 'production'`,
  `startGithubSignIn` creates the session immediately and returns `returnTo`.
- **Guard:** the production server refuses to serve the API (500, with the
  reason logged) unless all three GitHub variables are set, or
  `DEV_SIGN_IN=true`. See the Phase 5 notes.
- **Sessions:** random 32-byte token in an `HttpOnly; Secure; SameSite=Lax`
  cookie, stored hashed in `sessions`, 90-day sliding expiry. No signing secret
  (the template's `SESSION_SECRET` cookie signing is not used).
- **CSRF:** server functions are same-origin protected by `@solidjs/web`
  **(spike: `POST /_server` without an origin returns 403)**; `/api/events` is
  a read-only GET.
- **Open redirect:** `returnTo` must start with `/` and not `//`; otherwise
  `/current`.
- **Offline boot:** cache the last `getMe()` result in localStorage; offline,
  the UI trusts it so the queue and overlay keep working.
- **Tailnet-only domain:** OAuth still works. GitHub only redirects the browser
  (which is in the tailnet); the server needs outbound access to `github.com`
  and `api.github.com` for the code exchange and the user lookup. GitHub sign-in
  stays even though the tailnet already limits access.

## Domain, HTTPS, and the tailnet

- **HTTPS is required**: service workers, PWA install, the share target, and
  `Secure` cookies only work in a secure context.
- Coolify's proxy normally gets Let's Encrypt certificates through the HTTP-01
  challenge, which needs the domain reachable from the internet. A tailnet-only
  host can't answer it. Use the **DNS-01 challenge** in the Coolify proxy
  (Traefik) with a DNS-provider API token, ideally for a wildcard
  `*.homelab.einzelmensch.de` so future homelab apps reuse it. That token is a
  proxy setting, not an app secret.
- DNS: `todos.homelab.einzelmensch.de` resolves to the Coolify host's tailnet
  address, either as a public record pointing at the `100.x` address or through
  Tailscale split DNS. If a home router blocks private answers (DNS rebinding
  protection), prefer split DNS.
- **Off the tailnet means offline** for the app: the service worker serves the
  shell, edits go to the durable queue, and they sync once Tailscale reconnects.
  The sync indicator shows **Paused** meanwhile.
- **New origin:** localStorage (queue, device ID, cached identity) and the
  installed PWA belong to the old origin and don't carry over. The PWA (with its
  share target and "Add task" shortcut) is installed again from the new domain.
  Old and new apps run side by side until the old one is deleted; there is no
  DNS switch.

## PWA and service worker

- `vite-plugin-pwa` keeps the manifest, share target, shortcuts, and icons from
  today's `vite.config.ts`.
- **(spike)** In start mode the shell `index.html` is prerendered **after**
  `vite-plugin-pwa` writes `sw.js`. The result: `index.html` is missing from the
  precache list while the navigation route is bound to it, so the service
  worker fails to install and offline loads break. The plugin also cannot inject
  the manifest link or the registration script, because there is no authored
  `index.html`.
- Fix to implement and verify in Phase 1, in order of preference:
  1. A small Vite plugin with a `buildApp` hook that runs after Solid's
     prerender and calls `vite-plugin-pwa`'s `api.generateSW()`.
  2. Otherwise a post-build step (`workbox-build` `generateSW` over
     `dist/client`) in the `build` script.
- Add `<link rel="manifest" href="/manifest.webmanifest">` and theme-color meta
  to `src/Document.tsx`; register the worker from `start.clientSetup` via
  `virtual:pwa-register`.

## Migrations with SQLite on a persistent volume

- Generate with `drizzle-kit generate` from `src/server/db/schema.ts`; commit
  under `src/server/db/migrations/`. Never `drizzle-kit push`.
- Migrations ship in the image; the database lives on the volume at
  `/data/todos.db` (locally `./data/todos.db`, gitignored).
- Startup (from `start.serverSetup`, which runs before the server graph):
  1. Open the DB; `PRAGMA journal_mode = WAL`, `foreign_keys = ON`,
     `busy_timeout = 5000`.
  2. If migrations are pending, `VACUUM INTO
     '/data/backups/pre-<next-migration-tag>.db'`.
  3. Run Drizzle's `migrate()` (transactional, tracked in
     `__drizzle_migrations`).
- Rollback: restore the backup and redeploy the previous image.
- Column changes in SQLite rebuild the table; review generated SQL.
- Coolify may briefly run old and new containers together; prefer additive
  migrations.
- Drizzle: `drizzle-orm@rc` / `drizzle-kit@rc` (1.0 RC ships the `node-sqlite`
  driver; 0.45 does not). Fallback: Drizzle 0.45 + `better-sqlite3`.
- **(spike)** `node:sqlite` works from API routes and server code in both dev and
  the built Node server (SQLite 3.54.1).

## What carries over, what is rewritten

| Kind | Files |
| --- | --- |
| **Kept as is** (plain TS) | `src/lib/offline-todo-mutation-queue.ts`, `src/lib/todo-read-model-overlay.ts`, `src/lib/get-current-week-number.ts` (now `weeks.ts`), `src/db/collections.ts` (Valibot schemas), `src/style.css`, `public/*`, their tests |
| **Adapted** (transport only) | `src/lib/todo-sync.ts` (server function instead of RPC, typed error mapping), `src/composables/useTodoMutations.ts`, `src/composables/useDataExport.ts` → `src/lib/` |
| **Ported to Solid** (reactive glue) | `useTodoCreateQueueController.ts` (404 lines), `useTodoData.ts`, `useTodoReadModel.ts`, `useTodos.ts`, `useTodoSync.ts`, `useNetworkStatus.ts`, `useAuth.ts`, `lib/focus.ts`, `lib/shared-todo.ts` |
| **Rewritten as TSX** | `App.vue`, 8 components, 7 pages (~1,900 lines of Vue) |
| **Deleted** | `src/lib/supabase.ts`, `src/lib/auth-allowlist.ts`, `src/lib/env.ts`, `src/db/confirmed-todos.ts`, `src/db/connection.ts`, `src/db/out/*`, `patches/*`, Vue/Supabase-specific tests |

Other changes:

- Queue partition key becomes a fixed `owner`; device ID becomes a random UUID
  stored in localStorage (no `VITE_DEVICE_ID`).
- Lucide icons in use (`Archive`, `ArchiveRestore`, `Check`,
  `CircleUserRound`, `Inbox`, `LogOut`, `Menu`, `RefreshCcw`) come from
  `@lucide/solid`.
- `unplugin-fonts` and `@tailwindcss/vite` stay; `vite-plugin-vue-devtools`
  is replaced by `@solidjs/diagnostics` / `@solidjs/start-devtools` if wanted.
- Docs: rewrite `README.md`, `AGENTS.md` (tech stack, skill mappings),
  `.agents/vue-conventions.md` → Solid conventions, delete
  `.agents/supabase-tanstack-db.md`.

## Project layout

```text
env.ts                     typed env (server: optional GitHub vars)
vite.config.ts             solid({ start: { nodeServer, middleware, serverSetup, clientSetup }, ssr: false,
                           serverFunctions }), fileRoutes({ httpMethods: true }), tailwind, fonts, PWA
src/
  App.tsx, Document.tsx    layout, nav, sync status; shell document (manifest link)
  router.ts                createRouter({ routes: fileRoutes(pageRoutes) })
  middleware.ts            [createAPIHandler(routes)]
  client-setup.ts          service worker registration
  routes/                  index, backlog, current, future, unfinished, finished, archived,
                           auth/callback, api/events.ts, api/health.ts
  components/              TodoList, TodoItem, NewTodoForm, WeekSelect, SyncStatus, AuthStatus, ...
  lib/                     queue, overlay, todo-sync, live-updates, auth client, week helpers
  server/                  "use server" modules: todos.ts, auth.ts, events.ts
    db/                    client.ts (node:sqlite + Drizzle, pragmas, backup, migrate), schema.ts, migrations/
    setup.ts               start.serverSetup: open DB + migrate before serving
```

## Local development

```sh
vp install
vp dev        # UI + server functions + API routes; ./data/todos.db created and migrated
```

No `.env`. Sign-in uses the dev shortcut. Optional real GitHub login locally:
a second OAuth app with callback `http://localhost:<port>/auth/callback` and
the three variables in `.env.local`.

## Deployment on Coolify

- One application from a `Dockerfile`: `node:26-slim`, `vp install`,
  `vp build`, copy `dist/` and production `node_modules`; `CMD node
  dist/server/node.js` (`PORT`, `HOST`).
- Persistent volume at `/data`.
- Env: `NODE_ENV=production`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
  `ALLOWED_GITHUB_USER_ID`.
- Health check: `GET /api/health`.
- The Node server precompresses static files; leave compression of SSE to
  nobody (no proxy compression on `text/event-stream`).
- Backups: Coolify scheduled task, nightly `VACUUM INTO
  /data/backups/nightly-<date>.db`, keep 7.
- Domain: `todos.homelab.einzelmensch.de`, certificate via DNS-01 (see
  [Domain, HTTPS, and the tailnet](#domain-https-and-the-tailnet)).
- GitHub OAuth app callback:
  `https://todos.homelab.einzelmensch.de/auth/callback`.

## Data copy

1. On every device, open the old app at `todos.einzelmensch.de` and confirm the
   sync indicator shows **Synced**. Pending edits there are not carried over to
   the new origin.
2. Export once (the only step that touches a Supabase secret):

   ```sh
   psql "$SUPABASE_DB_URL" -c "\copy (select id, label, week_number, done, archived, created_at, updated_at, deleted_at, device_id from todos where deleted_at is null) to 'todos.csv' csv header"
   ```

3. Import: `vpx scripts/import-todos-csv.ts todos.csv` (idempotent on `id`).
   The old rows have no `week_year`; the import derives it the way the
   `todo_week_year` migration does: the ISO week-year of `created_at`, plus
   or minus one when the week is more than 26 weeks from the creation week.
4. Compare counts per view with the old app.

## Phases

Order changed on 2026-11-22: the UI port moved up to Phase 3 so the app is
usable again as early as possible. The views read through the Phase 2 queue
and overlay, so they come right after it; live updates and sign-in don't
change the views.


### Phase 1: Toolchain spike in the repo

Prove the risky integrations before porting UI code.

- [x] Replace Vue tooling with `@solidjs/vite-plugin` start mode (client
      rendering, server functions, `nodeServer`) under **Vite+**: `vp dev`,
      `vp build`, `vp test`, `vp check` (oxlint + type check on TSX).
- [x] One page rendering the todo list from `getTodos()`; one server function
      write; `node dist/server/node.js` serves it.
- [x] `node:sqlite` + Drizzle RC + startup migrations + pre-migration backup.
- [x] PWA: service worker generated after the shell prerender, `index.html`
      precached, offline reload works; manifest link and share target present.
      The offline reload was verified in Phase 2.
- [x] Move the existing plain-TS tests (queue, overlay, sync, shared todo)
      and get them green under `vp test`. The focus helpers went with the Vue
      components; their behavior returns with the UI port.

Findings while doing it (2026-11-22):

- The router only refreshes queries after a server function call made
  inside a core `action()`. Phase 2 replaced this with the store's own
  refetch.
- `<For>` passes a raw item by default and an accessor with a key function.
  Key todo lists by `id`: every revalidation returns fresh objects.
- vite-plugin-pwa needs `outDir: 'dist/client'` and must be limited to the
  client environment, or it writes a second worker into `dist/` from the
  server build. Registering `/sw.js` by hand avoids the `workbox-window`
  dependency that `virtual:pwa-register` needs.
- The pre-migration backup must check for an existing file before opening:
  opening in WAL mode creates it.
- The app uses `Temporal` natively (as on `main`), so browser tests need a
  recent Chromium. Don't pin Playwright to an old version: an unpinned
  `playwright-core` (1.65.1, Chromium 159 today) has it; 1.49 (Chromium 131)
  does not.

### Phase 2: Data path and offline queue

- [x] `applyTodoMutation` with idempotency, validation, typed errors.
- [x] Port the queue controller, read model, and sync status to Solid.
- [x] Tests: replayed mutation applies once; error mapping; overlay cleared only
      after a successful revalidate.

Notes (2026-11-22):

- The controller is plain TypeScript (`src/lib/todo-store.ts`), tested
  against the real server logic on an in-memory database; `src/lib/todos.ts`
  mirrors it into a Solid signal.
- A change the server refuses (`invalid`, `not-found`) is dropped from the
  queue and shown, instead of retrying forever and blocking everything behind
  it. Network and server failures retry with backoff (1, 2, 4, 8 s), then wait
  for **Retry** or the browser coming back online.
- The Supabase-specific `todo-sync.ts` and the queue's legacy-format migration
  were removed: the new origin starts with empty localStorage.
- Queue entries share one partition; per-user partitions are moot for one
  user. Revisit only if Phase 5 needs it.
- Verified in Chromium against the built server: add and toggle offline,
  reload offline (cached list plus pending changes), back online syncs.

### Phase 3: UI port

- [x] App shell, navigation, six views, new-todo form (share target, `?add=1`),
      week select, todo item actions, sync status. Sign-in UI (the
      share-flow sign-in gate, auth status) lands with Phase 5.
- [x] Component tests for the app (`src/App.test.tsx`): lanes, More views,
      the composer (Enter, Shift+Enter, composing, blank label, chosen week),
      share target, `?add=1`, complete, edit, move, archive and a refused
      change. They render the real app in happy-dom with Solid's own
      `render` and a fake for the two server functions, so no testing
      library. Lane rules and week options have unit tests.
- [x] Visual check of the ported views in Chromium (desktop and phone
      width), and the flows above end to end against the production build
      and the dev build (no Solid diagnostics).

Notes from the port:

- Lane definitions (path, titles, empty states, filter) live in one table,
  `src/lib/views.ts`, used by the header, the routes and the tests.
- Links are plain `<a>`; the router sets `aria-current="page"`, and the nav
  styles hang off it, so no active-route logic in components.
- Unknown paths and `/` go to `/current`.
- A todo in a past week shows that week in its select (the old select was
  blank there).
- The old UI had no delete button, so the port has none either; the store
  keeps `deleteTodo`/`restoreTodo` for later.
- Todos carry a year next to the week (`week_year`, the ISO week-year), so
  lanes compare (year, week) and the week select runs into the next year
  (2026 has 53 weeks). The old app compared bare week numbers, which wrapped
  at New Year. Weeks of another year show it: "Week 1, 2027". Select values
  use the ISO form `2026-W48`. Week helpers live in `src/lib/weeks.ts`.

### Phase 4: Live updates

- [x] Event bus + `GET /api/events` with heartbeat.
- [x] Client `from(EventSource)` → debounced `revalidate` on event, reconnect,
      focus, online.
- [x] Two tabs converge, including one offline then back online and a server
      restart.

Notes from doing it:

- No `from(EventSource)` or `revalidate`: the store owns the fetch (see
  Phase 2), so `src/lib/live-updates.ts` is a plain `EventSource` wrapper
  that calls the store's `refresh()`, debounced by 150 ms. The browser
  retries a dropped stream itself (`retry: 3000`); when it gives up (an
  error status), the wrapper retries with backoff from 5 s to 60 s.
- Refetches on every stream open (so on reconnect after a restart), on
  `online`, and on `visibilitychange` to visible (covers focus and a phone
  waking the app). Window `focus` alone adds nothing over that.
- The bus listener set lives on `globalThis`, so a module reloaded in
  `vp dev` doesn't strand open streams.
- `/api/events` has no auth yet; Phase 5 adds the session check.
- Checked with two browser contexts against `node dist/server/node.js` and
  `vp dev`: a change in one shows in the other within ~0.2 s, an offline
  todo arrives once its device is back online, and both converge after the
  server restarts.
- Each open tab holds one connection. Over HTTP/1.1 a browser allows six per
  origin; Coolify's proxy serves HTTPS with HTTP/2, so this only matters
  locally with many tabs.

### Phase 5: Authentication

- [x] Sessions, `oauth_states`, dev shortcut, production guard.
- [x] GitHub OAuth through the client callback page; share-flow sign-in.
- [x] Cached identity for offline boot.
- [x] Auth status in the header; re-auth state in the sync status.
- [x] Verify against the built server, not only `vp dev`.

Notes from doing it:

- No `arctic`: the authorize URL and the two GitHub requests are ~40 lines of
  `fetch` in `src/server/auth.ts`. No `redirect_uri` is sent, so GitHub uses
  the callback URL registered on the OAuth app; no scope is requested (the
  public profile carries the ID and login).
- Sessions are looked up once per request in `src/middleware.ts` and put on
  `event.locals.session`; a renewed session gets its cookie resent there.
  Server functions set cookies through `event.response.headers`.
- Signed out, `fetchTodos` and `sendTodoMutation` throw a 401 `Response`,
  which the browser receives as the thrown value. The store then keeps the
  queue as is, stops retrying, and shows **Signed out** in the sync pill;
  the lanes show a signed-out state and the composer becomes the sign-in
  card. `/api/events` answers 401.
- The store, the event stream and the first fetch wait for a session
  (`useAuth().whenSignedIn`). The last `getMe()` answer is cached in
  localStorage, so an offline start opens signed in with the cached list.
- The dev sign-in is the **Sign in** button: without a GitHub app the
  server creates the session at once and the page reloads at the return
  path. `DEV_SIGN_IN=true` allows the same in the production build, for local
  runs (`pnpm start`) and browser checks.
- Production is detected with `import.meta.env.PROD`: the built server does
  not set `NODE_ENV`. The guard can't run at import (the build prerenders the
  shell through the middleware, without secrets), so the first server
  function or API request checks it: a misconfigured server answers 500 on
  `/api/health` and every API call, and logs why. The page itself loads.
- The cookie is `Secure` only in the production build, so `vp dev` over plain
  http on a LAN address (a phone) can still sign in.
- Auth status sits in the "More views" panel (as in the old app), not the
  header bar; signed out, it replaces the composer.
- Checked on `vp dev` and the built server (`DEV_SIGN_IN=true`): signed-out
  lanes and 401s, share parameters kept through sign-in, cookie flags and
  90-day lifetime, lost cookie → signed out, sign-out, bad/replayed/cancelled
  callbacks, offline reload with the cached identity, and the Phase 4
  two-browser check. GitHub mode with dummy credentials: the redirect carries
  `client_id` and a one-time state, and GitHub's refusal of the code is shown
  on the callback page. A real GitHub sign-in waits for the OAuth app
  (Phase 6).

### Phase 6: Coolify deployment

- [ ] DNS-01 certificate for `*.homelab.einzelmensch.de` in the Coolify proxy;
      DNS for `todos.homelab.einzelmensch.de`.
- [ ] Dockerfile, `/data` volume, env vars, health check; GitHub OAuth app for
      the new domain.
- [ ] From a tailnet phone and laptop: sign in, two-device live updates through
      Coolify's proxy, PWA install + share target, offline replay (also with
      Tailscale switched off), a deploy with a pending migration.
- [ ] Nightly backup task.

### Phase 7: Switch over

- [ ] All devices **Synced** on the old app; copy data.
- [ ] Install the PWA from `todos.homelab.einzelmensch.de` on each device and
      sign in; uninstall the old PWA.
- [ ] Once you're happy, delete the Supabase project and the Netlify site.

## Risks

| Risk | Mitigation |
| --- | --- |
| Client start mode and server functions are experimental | Phase 1 proves them first. Fallback for server functions: plain API routes (`createAPIHandler`) called with `fetch`, already proven in the spike |
| `@solidjs/vite-plugin` under Vite+ instead of plain Vite 8 (spike used Vite 8.3.8) | Phase 1, first task |
| Service worker generated before the shell exists | Post-prerender `generateSW` (see [PWA](#pwa-and-service-worker)); offline reload test in Phase 1 |
| Navigations to server paths get `index.html` in production but not in dev | No navigable server routes; OAuth callback is a client page |
| Solid 2 ecosystem is one week old; testing library is an RC | Few dependencies; most tests cover plain-TS logic |
| Edits made in the old app after the data copy are lost | Copy only after all devices show **Synced**; re-copy by `id` if something was missed |
| No certificate for a tailnet-only domain (HTTP-01 fails) | DNS-01 challenge in the Coolify proxy |
| `drizzle-orm` 1.0 is an RC | Fallback: 0.45 + `better-sqlite3` |
| SSE buffered or closed by the proxy | 20 s heartbeat, `Cache-Control: no-cache`; verify through Coolify in Phase 6 |
| Validation errors are `retryable` and can block the queue | Pre-existing; keep for parity, revisit separately |

## Decisions

- **Domain:** new origin `todos.homelab.einzelmensch.de`, tailnet only; the old
  app stays on `todos.einzelmensch.de` until deleted.
- **Sign-in:** GitHub OAuth stays, despite the tailnet already restricting
  access.
- **Tests:** move existing tests where they carry over; write new ones for the
  Solid components and the server.

## Out of scope

- Multi-user support, SSR, incremental sync, passkeys, feature work.
