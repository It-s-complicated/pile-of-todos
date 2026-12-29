# AI Todo App

A SolidJS 2 todo application with weekly planning features, served by a small
Node server with SQLite. Single user. Runs locally without any secret.

## Commands

- `vp dev` - Start the development server (http://localhost:5173)
- `vp check` - Format, lint and type check
- `vp test` - Run the tests
- `vp build` - Build client, prerendered shell, service worker and Node server into `dist/`
- `pnpm start` - Run the production server (`dist/server/node.js`, port 3000)
- `pnpm migrate:generate` - Generate a migration after a schema change

## Tech Stack

- **Framework**: SolidJS 2 (`solid-js`, `@solidjs/web`) with `@solidjs/router` 2 file routes
- **Server**: `@solidjs/vite-plugin` start mode (client rendering, server functions, API routes, Node server)
- **Data**: SQLite via `node:sqlite` and Drizzle ORM/Kit 1.0; Valibot validation; durable localStorage mutation queue in the browser
- **Build Tooling**: Vite+ (`vp`)
- **Styling**: Tailwind CSS 4 via `@tailwindcss/vite`
- **PWA**: `vite-plugin-pwa` (generateSW)
- **Language/Tooling**: TypeScript 7, Oxlint, Oxfmt, Node 26

## Guidelines

- [Solid Conventions](.agents/solid-conventions.md)
- [TypeScript](.agents/typescript.md)
- [Database](.agents/database.md)
- [Styling](.agents/styling.md)
- [Architecture](.agents/architecture.md)

## Keep it simple

- Before coding, state the behavior needed today. Check the platform, the
  installed framework and library APIs (Solid, the router, the Solid Vite
  plugin, Valibot, Drizzle, `vite-plugin-pwa`) and existing app code. Reuse
  what fits. Prefer a little code over a new dependency.
- Test observable behavior, not implementation details. Never reproduce the
  production algorithm to compute expected results. A behavior-preserving
  rewrite should leave tests green.

## Pull requests

- Use the [PR template](.github/pull_request_template.md) even when creating
  a PR from a CLI or agent. For each custom alternative to existing
  functionality, new dependency, or substantial new abstraction, explain in
  the PR body what simpler option was considered, which requirement it
  misses, and why the added cost is justified. Write "None" if there are no
  exceptions.

## Code Review Rules

For every diff or PR and before marking work ready, use the project’s
[evidence-review skill](.agents/skills/evidence-review/SKILL.md).
Keep reviews read-only; never mutate the author’s checkout to test a finding.
Assign one role per independent reviewer; if alone, do two separate passes.

- **Correctness:** For sync changes, verify an offline addition survives a
  reload and applies once on the server after reconnect and retry, even
  if the first response is lost.
  A replay must not undo a later edit. Keep accepted changes visible until
  a refresh begun after acceptance confirms them. Report permanent refusals
  without blocking later edits. For migrations and MCP retries, see
  [Database](.agents/database.md); for auth and app updates while typing,
  see [Architecture](.agents/architecture.md).
- **Simplicity:** Check the platform and installed APIs listed above
  before accepting custom sync or coordination code. Block implementation-coupled
  tests and missing or unsupported “Simplicity exceptions”. Before a PR exists,
  flag what to document.

Give **Approve** or **Request changes** per role. Either can block.
Cite the location, evidence, impact and smallest fix; separate suggestions.

The skill is a tracked install from `RNGesus/agent-skills`, pinned in
`skills-lock.json`. Update it upstream, not in this copy.

## Solid 2 development

The [official template](https://github.com/solidjs/templates/blob/main/solid-v2/fullstack/AGENTS.md)
embeds the Solid primer. Use the installed primer mapped below and
`node_modules/solid-js/CHEATSHEET.md` for the versions in this project.

- Pass values as props and read them in JSX or tracked computations. Keep
  effects split into `createEffect(compute, apply)`. Update Solid stores through
  a draft callback. Browser todo writes go through `useTodos()`.
- `vp check` runs the Solid v2 preset through Oxlint. `vp run test --project dom`
  fails on Solid diagnostics during component tests. Look up the reported
  code in the repair guide below and fix its cause.
- For live captures, run `vp dev` with one app tab open. Check
  `GET /__solid/diagnostics` for connected clients. POST `{"method":"begin"}`,
  reproduce one interaction, then POST `{"method":"end"}` to the same endpoint.
  Give signals, memos and effects descriptive names to make reruns traceable.

# Skill mappings - when working in these areas, load the linked skill file into context.

Use `.agents/skills/` for skills installed in this repository. Pass
`--agent universal` to `pnpx skills add` and `pnpx skills install` to use that directory.

skills:

- task: "working on SolidJS components, reactivity, routes, or server functions"
  load: "node_modules/solid-js/skills/solid-2.0/SKILL.md"
- task: "fixing a Solid dev diagnostic ([CODE] message in the console)"
  load: "node_modules/solid-js/skills/reactivity-diagnostics/SKILL.md"
- task: "verifying Solid reactivity or investigating unnecessary recomputations"
  load: "node_modules/@solidjs/diagnostics/skills/agent-loops/SKILL.md"
- task: "working on Valibot schemas or transport validation"
  load: ".agents/skills/valibot/SKILL.md"

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->
