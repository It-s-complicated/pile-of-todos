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
- Both the server and CSV importer use `openAndMigrate` in
  `src/server/db/migrate.ts`. Before migrating an existing database it
  uses `VACUUM INTO` to save a consistent copy under `backups/` beside it.
- For schema or database-opening changes, verify each migration entry point
  with a populated previous database. Open the backup to check the original
  data. Confirm todos and replay records survive the upgrade.
- Prefer additive migrations so the previous image still works. Document
  intentional data loss and when rollback requires restoring the backup.

## Writes

- Browser and MCP todo writes use mutation intents (`src/lib/todo-mutation-intent.ts`):
  `create`, `update` or `delete` with a `mutationId`. Use random UUIDs for new
  todo IDs and browser mutation IDs.
- `applyTodoMutation` records the `mutationId` in `applied_mutations` in the
  same transaction as the change. A replay may notify tabs again but must
  not apply the change twice.
- When changing `create_todo` or its instructions, check what happens if
  the first response is lost. Safe retries require the same client ID and
  `idempotencyKey` from the first call onward. Adding the optional key only
  on retry can create a duplicate.
- Deletes are soft (`deleted_at`). Always set `updatedAt` on modifications.
