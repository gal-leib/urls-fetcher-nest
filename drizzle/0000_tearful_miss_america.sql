CREATE TABLE `fetch_jobs` (
	`job_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`urls` text NOT NULL,
	`submitted_at` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	`total_duration` integer
);
--> statement-breakpoint
CREATE TABLE `url_results` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` text NOT NULL,
	`url` text NOT NULL,
	`status` text NOT NULL,
	`http_status` integer,
	`response_body` text(100000),
	`response_headers` text,
	`duration` integer,
	`error` text,
	`fetched_at` integer,
	FOREIGN KEY (`job_id`) REFERENCES `fetch_jobs`(`job_id`) ON UPDATE no action ON DELETE cascade
);
