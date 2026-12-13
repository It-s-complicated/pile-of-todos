CREATE TABLE `applied_mutations` (
	`mutation_id` text PRIMARY KEY,
	`todo_id` text NOT NULL,
	`applied_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `todos` (
	`id` text PRIMARY KEY,
	`label` text NOT NULL,
	`week_number` integer,
	`done` integer NOT NULL,
	`archived` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`device_id` text
);
--> statement-breakpoint
CREATE INDEX `todos_updated_at_idx` ON `todos` (`updated_at`);