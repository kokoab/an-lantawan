CREATE TABLE `newsroom_activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ticket_id` integer NOT NULL,
	`person_id` integer NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`at` text NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `newsroom_tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `newsroom_ticket_activity` ON `newsroom_activity` (`ticket_id`,`id`);--> statement-breakpoint
CREATE TABLE `newsroom_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`ticket_id` integer NOT NULL,
	`person_id` integer NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`kind` text NOT NULL,
	`preview_url` text,
	`at` text NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `newsroom_tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_file_link` ON `newsroom_files` (`ticket_id`,`url`);--> statement-breakpoint
CREATE TABLE `newsroom_notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`person_id` integer NOT NULL,
	`ticket_id` integer,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`at` text NOT NULL,
	`read` integer DEFAULT false NOT NULL,
	`dedupe_key` text,
	`pushed_at` text,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ticket_id`) REFERENCES `newsroom_tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_notification_dedupe` ON `newsroom_notifications` (`person_id`,`dedupe_key`);--> statement-breakpoint
CREATE INDEX `newsroom_inbox` ON `newsroom_notifications` (`person_id`,`id`);--> statement-breakpoint
CREATE INDEX `newsroom_push_queue` ON `newsroom_notifications` (`pushed_at`,`id`);--> statement-breakpoint
CREATE TABLE `newsroom_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`title` text NOT NULL,
	`month` text NOT NULL,
	`document` text NOT NULL,
	`version` integer NOT NULL,
	`updated_at` text NOT NULL,
	`person_id` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `newsroom_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `newsroom_plan_month` ON `newsroom_plans` (`project_id`,`month`);--> statement-breakpoint
CREATE INDEX `newsroom_plan_updated` ON `newsroom_plans` (`updated_at`);--> statement-breakpoint
CREATE TABLE `newsroom_projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`year` text NOT NULL,
	`logo` text NOT NULL,
	`logo_url` text,
	`archived` integer DEFAULT false NOT NULL,
	`default_time` text NOT NULL,
	`member_ids` text NOT NULL,
	`reviewer_ids` text NOT NULL,
	`columns` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_year_prefix` ON `newsroom_projects` (`year`,`prefix`);--> statement-breakpoint
CREATE TABLE `newsroom_roles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`permissions` text NOT NULL,
	`protected` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_roles_name_unique` ON `newsroom_roles` (`name`);--> statement-breakpoint
CREATE TABLE `newsroom_subscriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`person_id` integer NOT NULL,
	`endpoint` text NOT NULL,
	`auth` text NOT NULL,
	`p256dh` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_subscriptions_endpoint_unique` ON `newsroom_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE INDEX `newsroom_subscriber` ON `newsroom_subscriptions` (`person_id`);--> statement-breakpoint
CREATE TABLE `newsroom_tickets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`number` integer NOT NULL,
	`key` text NOT NULL,
	`plan_id` integer,
	`row_id` text,
	`title` text NOT NULL,
	`type` text NOT NULL,
	`requirements` text NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`stage` text NOT NULL,
	`backlog` integer DEFAULT false NOT NULL,
	`post_at` text,
	`coverage_at` text,
	`location` text NOT NULL,
	`assignees` text NOT NULL,
	`reviewer_ids` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`checks` text DEFAULT '[]' NOT NULL,
	`channels` text DEFAULT '[]' NOT NULL,
	`facebook_urls` text DEFAULT '[]' NOT NULL,
	`website_url` text,
	`story_id` integer,
	`drive_folder_url` text,
	`published_at` text,
	`updated_at` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `newsroom_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`plan_id`) REFERENCES `newsroom_plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_ticket_number` ON `newsroom_tickets` (`project_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_plan_row` ON `newsroom_tickets` (`plan_id`,`row_id`);--> statement-breakpoint
CREATE INDEX `newsroom_ticket_updated` ON `newsroom_tickets` (`updated_at`);--> statement-breakpoint
CREATE INDEX `newsroom_deadline` ON `newsroom_tickets` (`stage`,`post_at`);--> statement-breakpoint
CREATE TABLE `newsroom_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`plan_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`title` text NOT NULL,
	`month` text NOT NULL,
	`document` text NOT NULL,
	`version` integer NOT NULL,
	`updated_at` text NOT NULL,
	`person_id` integer NOT NULL,
	FOREIGN KEY (`plan_id`) REFERENCES `newsroom_plans`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `newsroom_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `newsroom_plan_version` ON `newsroom_versions` (`plan_id`,`version`);--> statement-breakpoint
CREATE TABLE `__new_story_presence` (
	`story_id` integer NOT NULL,
	`person_id` integer NOT NULL,
	`seen_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`story_id`, `person_id`),
	FOREIGN KEY (`story_id`) REFERENCES `stories`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `editors`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- Presence is a 90-second heartbeat. Old masthead IDs cannot identify authenticated editors.
DROP TABLE `story_presence`;--> statement-breakpoint
ALTER TABLE `__new_story_presence` RENAME TO `story_presence`;--> statement-breakpoint
ALTER TABLE `editors` ADD `role_id` integer DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE `editors` ADD `avatar_url` text;--> statement-breakpoint
ALTER TABLE `editors` ADD `preferences` text;
--> statement-breakpoint
INSERT INTO newsroom_roles (id,name,permissions,protected) VALUES
(1,'Super admin','["tickets","workflow","publish","plan","projects","roles","stories","media","website","sumat","sportsfest","print"]',1),
(2,'Admin','["tickets","workflow","publish","plan","projects","stories","media","website","sumat","sportsfest","print"]',1),
(3,'Editorial Board','["tickets","workflow","publish","plan","stories","media"]',1),
(4,'Staffer','[]',1);
--> statement-breakpoint
-- Keep prior editors' publishing access. Only one active account gets account administration.
UPDATE editors SET role_id = CASE WHEN id = (
  SELECT id FROM editors WHERE archived_at IS NULL
  ORDER BY (lower(email) = 'anlantawan@lnu.edu.ph') DESC, id LIMIT 1
) THEN 1 ELSE 2 END WHERE archived_at IS NULL;
--> statement-breakpoint
-- Even simultaneous removals through the old and new account screens must leave an owner.
CREATE TRIGGER newsroom_last_super BEFORE UPDATE OF role_id,archived_at ON editors
WHEN OLD.role_id = 1 AND OLD.archived_at IS NULL
  AND (NEW.role_id != 1 OR NEW.archived_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM editors WHERE id != OLD.id AND role_id = 1 AND archived_at IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'Keep one active super admin');
END;
