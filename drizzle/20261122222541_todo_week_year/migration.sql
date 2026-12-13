PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_todos` (
	`id` text PRIMARY KEY,
	`label` text NOT NULL,
	`week_year` integer,
	`week_number` integer,
	`done` integer NOT NULL,
	`archived` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text,
	CONSTRAINT "todos_week_check" CHECK(("week_year" is null) = ("week_number" is null))
);
--> statement-breakpoint
-- Existing rows only have a week number. Their year is the ISO week-year of
-- the day they were created, plus or minus one when the week is more than half
-- a year away from that day's week (week 2 planned in week 50 is next year's).
INSERT INTO `__new_todos`(`id`, `label`, `week_year`, `week_number`, `done`, `archived`, `created_at`, `updated_at`, `deleted_at`, `device_id`) SELECT `id`, `label`,
	CASE WHEN `week_number` IS NULL THEN NULL ELSE
		CAST(strftime('%G', `created_at` / 1000, 'unixepoch') AS integer) + CASE
			WHEN `week_number` < CAST(strftime('%V', `created_at` / 1000, 'unixepoch') AS integer) - 26 THEN 1
			WHEN `week_number` > CAST(strftime('%V', `created_at` / 1000, 'unixepoch') AS integer) + 26 THEN -1
			ELSE 0
		END
	END,
	`week_number`, `done`, `archived`, `created_at`, `updated_at`, `deleted_at`, `device_id` FROM `todos`;--> statement-breakpoint
DROP TABLE `todos`;--> statement-breakpoint
ALTER TABLE `__new_todos` RENAME TO `todos`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `todos_updated_at_idx` ON `todos` (`updated_at`);