ALTER TABLE `newsroom_projects` ADD `fields` text;--> statement-breakpoint
ALTER TABLE `newsroom_projects` ADD `reminder_time` text DEFAULT '09:00' NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_projects` ADD `default_folder` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_projects` ADD `default_document` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `output` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `field_values` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `event_date` text;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `event_end` text;--> statement-breakpoint
CREATE INDEX `newsroom_event_date` ON `newsroom_tickets` (`event_date`,`stage`);