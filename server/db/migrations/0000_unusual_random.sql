CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tree_id` text,
	`user_name` text,
	`user_email` text,
	`action` text NOT NULL,
	`entity_type` text,
	`entity_id` text,
	`detail` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_tree_idx` ON `audit_log` (`tree_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `citations` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`source_id` text NOT NULL,
	`owner_type` text NOT NULL,
	`owner_id` text NOT NULL,
	`context` text,
	`page` text,
	`extra` text DEFAULT '[]' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cit_owner_idx` ON `citations` (`owner_type`,`owner_id`);--> statement-breakpoint
CREATE INDEX `cit_tree_idx` ON `citations` (`tree_id`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`person_id` text,
	`family_id` text,
	`type` text NOT NULL,
	`subtype` text,
	`value` text,
	`date` text,
	`year` integer,
	`place` text,
	`note` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`extra` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `events_person_idx` ON `events` (`person_id`);--> statement-breakpoint
CREATE INDEX `events_family_idx` ON `events` (`family_id`);--> statement-breakpoint
CREATE INDEX `events_tree_idx` ON `events` (`tree_id`);--> statement-breakpoint
CREATE TABLE `families` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`xref` text,
	`husband_id` text,
	`wife_id` text,
	`marriage_date` text,
	`marriage_place` text,
	`marriage_year` integer,
	`divorce_date` text,
	`divorce_place` text,
	`notes` text,
	`extra` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`husband_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`wife_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `families_tree_idx` ON `families` (`tree_id`);--> statement-breakpoint
CREATE INDEX `families_xref_idx` ON `families` (`tree_id`,`xref`);--> statement-breakpoint
CREATE INDEX `families_husb_idx` ON `families` (`husband_id`);--> statement-breakpoint
CREATE INDEX `families_wife_idx` ON `families` (`wife_id`);--> statement-breakpoint
CREATE TABLE `family_children` (
	`family_id` text NOT NULL,
	`person_id` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`relation` text,
	PRIMARY KEY(`family_id`, `person_id`),
	FOREIGN KEY (`family_id`) REFERENCES `families`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `fc_person_idx` ON `family_children` (`person_id`);--> statement-breakpoint
CREATE TABLE `media` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`person_id` text NOT NULL,
	`filename` text NOT NULL,
	`thumb_filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`width` integer,
	`height` integer,
	`size` integer,
	`caption` text,
	`date` text,
	`is_primary` integer DEFAULT 0 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `media_person_idx` ON `media` (`person_id`);--> statement-breakpoint
CREATE INDEX `media_tree_idx` ON `media` (`tree_id`);--> statement-breakpoint
CREATE TABLE `people` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`xref` text,
	`given` text DEFAULT '' NOT NULL,
	`surname` text DEFAULT '' NOT NULL,
	`prefix` text,
	`suffix` text,
	`nickname` text,
	`sex` text DEFAULT 'U' NOT NULL,
	`birth_date` text,
	`birth_place` text,
	`birth_year` integer,
	`death_date` text,
	`death_place` text,
	`death_year` integer,
	`deceased` integer DEFAULT 0 NOT NULL,
	`burial_date` text,
	`burial_place` text,
	`notes` text,
	`extra` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `people_tree_idx` ON `people` (`tree_id`);--> statement-breakpoint
CREATE INDEX `people_xref_idx` ON `people` (`tree_id`,`xref`);--> statement-breakpoint
CREATE INDEX `people_name_idx` ON `people` (`tree_id`,`surname`,`given`);--> statement-breakpoint
CREATE TABLE `shares` (
	`token` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`label` text,
	`redact_living` integer DEFAULT 1 NOT NULL,
	`hide_birth_dates` integer DEFAULT 0 NOT NULL,
	`hide_notes` integer DEFAULT 0 NOT NULL,
	`hide_places` integer DEFAULT 0 NOT NULL,
	`hide_photos` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`revoked_at` integer,
	`last_accessed_at` integer,
	`access_count` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `shares_tree_idx` ON `shares` (`tree_id`);--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`xref` text,
	`title` text,
	`author` text,
	`publication` text,
	`repository` text,
	`extra` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sources_tree_idx` ON `sources` (`tree_id`,`xref`);--> statement-breakpoint
CREATE TABLE `trees` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`source_file` text,
	`header` text DEFAULT '[]' NOT NULL,
	`raw_records` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
