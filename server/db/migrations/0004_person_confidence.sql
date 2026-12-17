ALTER TABLE `people` ADD `confidence` integer;
--> statement-breakpoint
UPDATE `people`
SET `confidence` = CASE
	WHEN `notes` LIKE 'Confidence: 10/10%' THEN 10
	WHEN `notes` LIKE 'Confidence: 9/10%' THEN 9
	WHEN `notes` LIKE 'Confidence: 8/10%' THEN 8
	WHEN `notes` LIKE 'Confidence: 7/10%' THEN 7
	WHEN `notes` LIKE 'Confidence: 6/10%' THEN 6
	WHEN `notes` LIKE 'Confidence: 5/10%' THEN 5
	WHEN `notes` LIKE 'Confidence: 4/10%' THEN 4
	WHEN `notes` LIKE 'Confidence: 3/10%' THEN 3
	WHEN `notes` LIKE 'Confidence: 2/10%' THEN 2
	WHEN `notes` LIKE 'Confidence: 1/10%' THEN 1
	ELSE NULL
END
WHERE `confidence` IS NULL AND `notes` LIKE 'Confidence: %/10%';
