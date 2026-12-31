DROP INDEX `stories_section_feed`;--> statement-breakpoint
CREATE INDEX `stories_section_feed` ON `stories` (`section_id`,`published_at`,`id`,`status`);