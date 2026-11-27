CREATE TABLE `mail_contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`company` text NOT NULL,
	`email` text NOT NULL,
	`basis` text NOT NULL,
	`evidence` text NOT NULL,
	`status` text NOT NULL,
	`notes` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contacts_owner_idx` ON `mail_contacts` (`owner_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `contacts_owner_email_uidx` ON `mail_contacts` (`owner_id`,`email`);--> statement-breakpoint
CREATE TABLE `mail_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `drafts_owner_idx` ON `mail_drafts` (`owner_id`);--> statement-breakpoint
CREATE INDEX `drafts_contact_idx` ON `mail_drafts` (`owner_id`,`contact_id`);--> statement-breakpoint
CREATE TABLE `mail_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`draft_id` text,
	`idempotency_key` text,
	`recipient_email` text NOT NULL,
	`sender_email` text NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`status` text NOT NULL,
	`provider_message_id` text,
	`last_event` text NOT NULL,
	`sent_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`attachment_name` text
);
--> statement-breakpoint
CREATE INDEX `messages_owner_idx` ON `mail_messages` (`owner_id`);--> statement-breakpoint
CREATE INDEX `messages_recipient_idx` ON `mail_messages` (`owner_id`,`recipient_email`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_owner_key_uidx` ON `mail_messages` (`owner_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `messages_owner_draft_uidx` ON `mail_messages` (`owner_id`,`draft_id`);--> statement-breakpoint
CREATE TABLE `mail_settings` (
	`owner_id` text PRIMARY KEY NOT NULL,
	`sender_name` text NOT NULL,
	`sender_email` text NOT NULL,
	`reply_to` text NOT NULL,
	`checked_at` text,
	`sender_verified` text DEFAULT 'false' NOT NULL,
	`domain_authenticated` text DEFAULT 'false' NOT NULL,
	`connection_error` text
);
