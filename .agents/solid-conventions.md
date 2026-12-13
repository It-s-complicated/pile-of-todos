# Solid Conventions

SolidJS 2 differs from 1.x and from React in ways that compile fine and fail
at runtime. Before editing Solid code, read the installed primer at
`node_modules/solid-js/skills/solid-2.0/SKILL.md` and check unfamiliar APIs
against `node_modules/solid-js/CHEATSHEET.md`. Both match the installed version.
The [Solid 2 documentation index](https://docs.solidjs.com/llms.txt) links
to individual guides in Markdown.

## Components

- Function components in `.tsx`, PascalCase file and function names.
- Props are values at the call site (`<Row todo={todo()} />`), never
  accessors. Don't destructure props; read `props.x`.
- Components run once. Read changing values in JSX, memos or effect computations.
  In `createEffect(compute, apply)`, track dependencies in `compute` and do
  side effects in `apply`. Give complex computations a `name` for diagnostics.
- Use `class={['base', { active: isActive() }]}` for conditional classes.
- DOM attributes are the HTML names: `maxlength`, `tabindex`, `class`. ARIA
  attributes take strings (`aria-pressed={done ? 'true' : 'false'}`).
- Icons come from `@lucide/solid` (not `lucide-solid`).
- The `JSX` type comes from `@solidjs/web`, not `solid-js`.
- Reads lag writes until the next microtask. When a handler must see the DOM
  a write produces (focus a field it just showed), call `flush()` first.

## Lists

- `<For>` callback shapes depend on keying:
  - default (by identity): raw item, index accessor;
  - `keyed={(todo) => todo.id}`: item accessor (`todo()`);
  - `keyed={false}`: item accessor, plain index.
- Server data arrives as fresh objects on every revalidation, so key lists of
  todos by `id`. Identity keying rebuilds every row (dev warns
  `UNSTABLE_LIST_IDENTITY`).

## Data

- Todo data comes from `useTodos()` (`src/lib/todos.ts`): the merged list,
  sync status, and create/update/delete. Don't call the server functions in
  `src/lib/todos-api.ts` from components; every write must go through the
  store's durable queue.
- The store (`src/lib/todo-store.ts`) is plain TypeScript with no Solid
  imports, so it is tested without a DOM. Keep it that way.
- Signals mirrored from outside Solid are written after the current render
  (`queueMicrotask`), not during it (dev warns
  `REACTIVE_WRITE_IN_OWNED_SCOPE`).
- Don't write signals from an effect that runs because of a navigation (a
  route-change effect closing a menu): the write joins the navigation's
  transition and can freeze routing. Close things from event handlers
  (link click, `popstate`, focus leaving) instead.
- Diagnostics printed in dev (`[CODE] message`) point to a section of
  `node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md`. Fix the
  cause; never silence them with `untrack`.

## Routes

- File routes in `src/routes/`: `.tsx` files are pages, `.ts` files export
  HTTP method handlers (`GET`, `POST`) for `/api/*`.
- Links are plain `<a href>`; the router intercepts them and sets
  `aria-current="page"` on the current one. Style the active state with
  `aria-[current=page]:` variants rather than comparing paths.
- Lanes are defined once in `src/lib/views.ts`; add or change a lane there.
- The production server answers every HTML navigation with the prerendered
  shell before middleware runs. Anything a browser navigates to (such as an
  OAuth callback) must be a page that then calls a server function, not an
  API route.

## View filtering

Implemented in `src/lib/views.ts`:

A todo's week is its ISO year and week (`weekYear`, `weekNumber`, both null
for the backlog); compare weeks with `compareWeeks` from `src/lib/weeks.ts`,
never bare week numbers.

- **backlog**: no week, `!archived`
- **current-week**: the current week, `!archived`
- **future**: a later week, `!archived`
- **unfinished**: an earlier week, `!done && !archived`
- **finished**: `done === true && !archived`
- **archived**: `archived === true`
- Every view hides soft-deleted todos (`deletedAt !== null`).

## Tests

- The DOM project wraps each test in `captureArtifact` and checks
  `expectNoDiagnostics` in `src/test/solid-diagnostics.ts`. For a rerun budget,
  capture the specific interaction with attribution enabled and assert on a
  named scope. See the `agent-loops` skill in `@solidjs/diagnostics`.
- `.test.ts` runs in Node, `.test.tsx` in happy-dom (two Vitest projects in
  `vite.config.ts`; the Solid plugin compiles each for its environment).
  The DOM comes from `src/test/happy-dom-environment.ts`, not Vitest's
  built-in `happy-dom`, so it works whichever Vitest `vp` runs.
- Component tests render the real `App` with `render` from `@solidjs/web`
  and the helpers in `src/test/dom.ts`; `src/test/fake-todo-server.ts`
  stands in for the server functions (`vi.mock('@/lib/todos-api')`).
- The todo store is a module singleton: `vi.resetModules()` and import the
  app again for a fresh one per test.
- Give Solid a tick between a write and an assertion or the next event
  (`await type(...)`, `await tick()`), as a browser would.
