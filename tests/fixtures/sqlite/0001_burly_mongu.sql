ALTER TABLE `mail_contacts` ADD `pipeline_stage` text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_contacts` ADD `next_action_on` text;--> statement-breakpoint
ALTER TABLE `mail_contacts` ADD `follow_ups_paused` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_contacts` ADD `last_reply_at` text;--> statement-breakpoint
ALTER TABLE `mail_contacts` ADD `reply_note` text DEFAULT '' NOT NULL;