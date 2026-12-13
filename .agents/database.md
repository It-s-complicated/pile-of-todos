# Database Guidelines

## SQLite

- `node:sqlite` (built into Node 26) with Drizzle ORM's `node-sqlite`
  driver. Queries are synchronous: finish them with `.run()`, `.get()` or
  `.all()`.
- `getDatabase()` opens `DATABASE_PATH` (default `data/todos.db`) on first
  use, in WAL mode. Don't open it at module load: `vp build` imports the
  server to prerender the shell.
- Columns are snake_case in SQL; give each column its SQL name explicitly in
  `src/server/db/schema.ts` (drizzle-kit ignores `casing`).

## Migrations

- Change `src/server/db/schema.ts`, run `pnpm migrate:generate`, review the
  SQL in `drizzle/`, commit it. Never use `drizzle-kit push`.
- The server applies pending migrations when it opens the database, after
  copying the file to `data/backups/pre-migration-*.db` with `VACUUM INTO`.
- Keep migrations additive where possible: the previous image must still run
  against the migrated database if a deploy is rolled back.

## Writes

- Every write is a mutation intent (`src/lib/todo-mutation-intent.ts`):
  `create`, `update` or `delete` with a client-generated `mutationId`.
- `applyTodoMutation` records the `mutationId` in `applied_mutations` in the
  same transaction as the change, so a retried intent applies once.
- Deletes are soft (`deleted_at`). Always set `updatedAt` on modifications.
- Use `crypto.randomUUID()` for todo and mutation IDs.
