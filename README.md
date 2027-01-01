# Pile of Todos

A weekly planning todo app for one person: SolidJS 2 in the browser, a small
Node server with SQLite, installable as a PWA.

For historical context, see the [migration plan](docs/plans/2026-11-22-supabase-to-coolify-sqlite-migration.md).

## What it does

- Capture tasks into a backlog or assign them to upcoming weeks (ISO weeks with their year, so planning runs across New Year).
- On launchers that support PWA shortcuts, long-press the installed app icon and choose **Add task** to open the current-week view with the task composer focused. Creating tasks still requires a signed-in session.
- Receive shared text and links through Android's share sheet when installed with a supporting browser, such as Chrome. Review and edit the shared draft, then add it to the backlog or select a week.
- Navigate focused list views: Backlog, Current, Future, Unfinished, Completed, and Archived.
- Keep working offline with queued mutations that sync later.
- Live updates across tabs and devices: a change shows up everywhere else within a moment.

## Share text and links on Android

Install Pile of Todos from Chrome, then choose it from another app's **Share** menu. Shared titles, text, and URLs open in an editable composer; sharing never creates a task automatically. New shared tasks default to the backlog. File and image sharing are not supported.

Sign-in is required before the create form is shown. While signed out, the incoming share URL stays intact as the return URL for sign-in when the encoded path is at most 2000 characters (longer return paths fall back to `/current`). After authentication, shared content populates the existing create form directly and the share parameters are removed. The form keeps edits in memory; reloading clears unsaved edits. Saving resets the form and uses the existing offline-capable mutation queue. Content over 500 characters stays intact for editing and must be shortened before saving.

Existing Android installations may take time to pick up manifest changes. If the app does not appear in the share sheet after deployment, reopen it online and allow the installed app to update; reinstall if necessary. Support depends on the browser and installation method.

To check a deployed installation on a phone:

1. Share a webpage from Chrome and selected text from another app. Confirm the title and link/text appear without creating a task.
2. While signed out, share a link and confirm sign-in is shown instead of the form. Sign in and confirm the shared text appears in the form without saving automatically. Edit it and choose a week before saving.
3. Add the task and confirm it appears once in Backlog. Repeat while offline after the app has been cached and a session restored; reconnect to confirm sync.
4. Share content longer than 500 characters and confirm it remains editable. Try saving and confirm the existing form validation requires shortening it to 500 characters.

## Run it locally

Node 26 and [Vite+](https://viteplus.dev) (`vp`). No accounts, keys or `.env`
file are needed.

```sh
vp install
vp dev          # http://localhost:5173
```

The database is created and migrated on first use at `data/todos.db`
(ignored by git). Delete the folder to start over.

Locally there is no sign-in provider: **Sign in** signs you in at once.

To run the production build:

```sh
vp build
HOST=127.0.0.1 DEV_SIGN_IN=true node dist/server/node.js   # http://127.0.0.1:3000
```

Without OIDC configuration, the production build can serve the shell but
browser API requests and the health check return 500. For local testing,
`DEV_SIGN_IN=true` enables instant sign-in and allows token-free MCP access
when neither `MCP_RESOURCE_URI` nor `MCP_OAUTH_ISSUER` is set. Keep this
server bound to the loopback interface.

## Sign-in

Production signs in through [Pocket ID](https://pocket-id.org), the shared
passkey OpenID Connect provider at `https://auth.homelab.einzelmensch.de`:
authorization code flow with PKCE (S256), a nonce, the RFC 9207 `iss` check,
and the ID token verified against the provider's JWKS. Only the account whose
`sub` is `ALLOWED_OIDC_SUB` gets a session; the session itself is the app's own
90-day cookie, as before.

In Pocket ID, the app's client is:

- **Name:** Pile of Todos, **public client:** off (confidential), **PKCE:** on
- **Callback URL:** `https://todos.homelab.einzelmensch.de/auth/callback`
  (plus one per preview origin that should sign in)
- **Allowed groups:** a group holding only your user (e.g. `app:todos`)

`ALLOWED_OIDC_SUB` is your user's ID in Pocket ID (Administration → Users →
your user, or the `sub` of any ID token it issues).

## Environment variables

All settings are optional locally. `vp dev` reads `.env.local`. For `pnpm start`,
set variables in the process environment. To load the file explicitly,
run `node --env-file=.env.local dist/server/node.js` instead.
The Node server reads `HOST` and `PORT` directly.
`env.ts` validates the application settings.

| Variable             | Default         | Purpose                                                                                                                                       |
| -------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_PATH`      | `data/todos.db` | SQLite file, relative to the working directory. `/data/todos.db` in the container.                                                            |
| `PORT`               | `3000`          | Port of the production server.                                                                                                                |
| `OIDC_ISSUER`        |                 | The provider's issuer, e.g. `https://auth.homelab.einzelmensch.de` (no trailing slash). Required in production, together with the next three. |
| `OIDC_CLIENT_ID`     |                 | The app's client ID in Pocket ID.                                                                                                             |
| `OIDC_CLIENT_SECRET` |                 | The app's client secret in Pocket ID.                                                                                                         |
| `ALLOWED_OIDC_SUB`   |                 | The `sub` (Pocket ID user ID) of the one account allowed in.                                                                                  |
| `DEV_SIGN_IN`        | `false`         | `true` lets the production build sign in without the provider, like `vp dev`. For local runs only; never on a reachable server.               |

### MCP access

The tools in `src/server/mcp.ts` share the browser's todo database.
`src/server/mcp-auth.ts` checks access independently of browser sessions.
In production with `DEV_SIGN_IN` off, `POST /api/mcp` returns 503 until both
the resource URI and an issuer are configured.

- Set `MCP_RESOURCE_URI` to the public endpoint URL (for example, `https://todos.example.org/api/mcp`). It must match the token audience.
- Set `MCP_OAUTH_ISSUER` to override the default issuer, `OIDC_ISSUER`. Omit trailing slashes from the issuer and resource URI.
- To restrict access to specific token subjects, set `MCP_OAUTH_ALLOWED_SUBS` to a comma-separated list. The browser's `ALLOWED_OIDC_SUB` applies only to browser sign-in.

For safe `create_todo` retries after a lost response, supply an `idempotencyKey`
on the first call and reuse it with the same client ID on every retry.

## Scripts

- `vp dev`: development server with server functions and API routes.
- `vp check`: format, lint and type check.
- `vp test`: unit and component tests (Vitest). `.test.ts` files run in Node, `.test.tsx` files in happy-dom.
- `vp build`: client bundle, prerendered shell, service worker and Node server in `dist/`.
- `pnpm start`: run `dist/server/node.js`.
- `pnpm migrate:generate`: generate a migration in `drizzle/` after changing `src/server/db/schema.ts`. Review the SQL and commit it; on first database access the server backs up an existing database before applying pending migrations.
- `pnpm db:studio`: browse the local database.

## How it fits together

- `src/routes/`: file routes. `.tsx` files are pages rendered in the browser (one per lane plus `/auth/callback`; `/` and unknown paths go to `/current`); `.ts` files under `api/` are HTTP handlers (`/api/health`, `/api/events`, `/api/mcp`).
- `src/components/`: the UI. `AppShell` holds the header, lane title, sync error and the composer (`NewTodoForm`) around the routed lane (`TodoLane` → `TodoList` → `TodoItem`).
- `src/lib/views.ts`: the six lanes in one table: path, label, titles, empty state and filter.
- `src/lib/todo-store.ts`: the browser's todo data. Changes show at once, wait in a localStorage queue, are sent in order with retries, and stay overlaid until the server's list confirms them. The last list is cached so the app opens offline. `src/lib/todos.ts` exposes it to components as Solid signals (`useTodos()`).
- `src/lib/todos-api.ts`: server functions (`'use server'`): `fetchTodos` (a `GET`) and `saveTodoMutation`. Both need a session.
- Sign-in: `src/lib/auth-api.ts` (server functions `getMe`, `startSignIn`, `completeSignIn`, `signOut`), `src/server/auth.ts` (sessions, OAuth state with PKCE and nonce, provider discovery and the ID token check), `src/middleware.ts` (looks up browser sessions), `src/routes/auth/callback.tsx` (where Pocket ID returns to) and `src/lib/auth.ts` (the browser's sign-in state, cached for offline starts).
- Live updates: `GET /api/events` (`src/server/events.ts`) tells every open tab when a todo changed; `src/lib/live-updates.ts` refetches.
- `src/server/`: server-only code. `todos.ts` applies mutation intents exactly once (the mutation ID is recorded in the same transaction); `db/` holds the Drizzle schema and the SQLite client.
- `src/lib/`: also the queue storage, the overlay merge, the sync status, the mutation intent schema, and share-target parsing.
- `drizzle/`: committed SQL migrations.
