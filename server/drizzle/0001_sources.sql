CREATE TABLE `sources` (
	`name` text PRIMARY KEY NOT NULL,
	`first_polled_at` integer NOT NULL
);
--> statement-breakpoint
-- Hand-added (D57): sources that already stored events have been polled; without this, an upgraded DB would
-- treat their next poll as a first poll and silently swallow new events once more.
INSERT INTO `sources` (`name`, `first_polled_at`) SELECT `source`, MIN(`created_at`) FROM `events` GROUP BY `source`;
