ALTER TABLE `media` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `media` ADD `original_name` text;--> statement-breakpoint
ALTER TABLE `shares` ADD `hide_documents` integer DEFAULT 1 NOT NULL;