CREATE TABLE `newsroom_project_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`start_date` text,
	`end_date` text,
	`completed` integer DEFAULT false NOT NULL,
	`drive_folder_url` text,
	FOREIGN KEY (`project_id`) REFERENCES `newsroom_projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `newsroom_project_events_by_project` ON `newsroom_project_events` (`project_id`,`start_date`);--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `event_id` integer REFERENCES newsroom_project_events(id);--> statement-breakpoint
CREATE INDEX `newsroom_tickets_by_event` ON `newsroom_tickets` (`event_id`,`project_id`,`stage`);