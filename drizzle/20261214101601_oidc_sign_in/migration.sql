-- Sign-ins in progress are single-use and last 10 minutes, so the table is
-- recreated rather than altered (SQLite can't add NOT NULL columns without a
-- default). Anyone mid-sign-in during the deploy just clicks Sign in again.
DROP TABLE `oauth_states`;--> statement-breakpoint
CREATE TABLE `oauth_states` (
	`state_hash` text PRIMARY KEY,
	`return_to` text NOT NULL,
	`code_verifier` text NOT NULL,
	`nonce` text NOT NULL,
	`expires_at` integer NOT NULL
);
