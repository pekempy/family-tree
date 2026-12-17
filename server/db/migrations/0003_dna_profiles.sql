CREATE TABLE `dna_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`tree_id` text NOT NULL,
	`person_id` text NOT NULL,
	`vendor` text NOT NULL,
	`build` text DEFAULT 'GRCh37' NOT NULL,
	`original_name` text,
	`filename` text NOT NULL,
	`file_size` integer NOT NULL,
	`total_snps` integer NOT NULL,
	`called_snps` integer NOT NULL,
	`inferred_sex` text DEFAULT 'U' NOT NULL,
	`report_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`person_id`) REFERENCES `people`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dna_person_uidx` ON `dna_profiles` (`person_id`);--> statement-breakpoint
CREATE INDEX `dna_tree_idx` ON `dna_profiles` (`tree_id`);