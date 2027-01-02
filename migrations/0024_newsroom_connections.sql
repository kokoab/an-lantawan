CREATE TABLE `newsroom_connections` (
	`provider` text PRIMARY KEY NOT NULL,
	`grant` text NOT NULL,
	`connected_by` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`connected_by`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `facebook_publications` (
	`ticket_id` integer PRIMARY KEY NOT NULL,
	`editor_id` integer NOT NULL,
	`request_hash` text NOT NULL,
	`started_at` text NOT NULL,
	`url` text,
	FOREIGN KEY (`ticket_id`) REFERENCES `newsroom_tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`editor_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `access_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`reviewed_at` integer,
	`reviewed_by` integer,
	FOREIGN KEY (`reviewed_by`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "access_requests_status" CHECK("access_requests"."status" in ('pending', 'approved', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `access_requests_email_unique` ON `access_requests` (`email`);--> statement-breakpoint
CREATE INDEX `access_requests_queue` ON `access_requests` (`status`,`id`);