ALTER TABLE `newsroom_activity` ADD `rich_text` text;--> statement-breakpoint
ALTER TABLE `newsroom_activity` ADD `image_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_projects` ADD `ticket_types` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `board_rank` real;--> statement-breakpoint
ALTER TABLE `newsroom_tickets` ADD `requirements_rich` text;--> statement-breakpoint
ALTER TABLE `editors` ADD `position` text DEFAULT '' NOT NULL;