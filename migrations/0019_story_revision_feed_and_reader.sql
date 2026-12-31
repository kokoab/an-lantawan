ALTER TABLE `issues` ADD `background_color` text DEFAULT '#181716' NOT NULL;--> statement-breakpoint
ALTER TABLE `issues` ADD `background_id` integer REFERENCES media(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE `issues` ADD `page_turn` text DEFAULT 'flip' NOT NULL;--> statement-breakpoint
ALTER TABLE `issues` ADD `audio_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `issues_audio_key` ON `issues` (`audio_key`);--> statement-breakpoint
ALTER TABLE `stories` ADD `revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `stories` ADD `creation_key` text;--> statement-breakpoint
CREATE UNIQUE INDEX `stories_creation_key` ON `stories` (`creation_key`);--> statement-breakpoint
CREATE INDEX `stories_edit_order` ON `stories` (`updated_at`,`id`);--> statement-breakpoint
CREATE INDEX `stories_published_order` ON `stories` (`published_at`,`id`);--> statement-breakpoint
CREATE INDEX `stories_kind_feed` ON `stories` (`kind`,`published_at`,`id`);--> statement-breakpoint
CREATE INDEX `people_name` ON `people` (lower("name"));