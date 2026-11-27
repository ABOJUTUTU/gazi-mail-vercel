CREATE TABLE IF NOT EXISTS mail_contacts (
 id text PRIMARY KEY, owner_id text NOT NULL,name text NOT NULL,company text NOT NULL,email text NOT NULL,
 basis text NOT NULL,evidence text NOT NULL,status text NOT NULL,notes text NOT NULL,created_at text NOT NULL,
 pipeline_stage text NOT NULL DEFAULT 'new',next_action_on text,follow_ups_paused integer NOT NULL DEFAULT 0,
 last_reply_at text,reply_note text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS contacts_owner_idx ON mail_contacts(owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS contacts_owner_email_uidx ON mail_contacts(owner_id,email);
CREATE TABLE IF NOT EXISTS mail_drafts (
 id text PRIMARY KEY,owner_id text NOT NULL,contact_id text NOT NULL,subject text NOT NULL,body text NOT NULL,created_at text NOT NULL,updated_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS drafts_owner_idx ON mail_drafts(owner_id);
CREATE INDEX IF NOT EXISTS drafts_contact_idx ON mail_drafts(owner_id,contact_id);
CREATE TABLE IF NOT EXISTS mail_messages (
 id text PRIMARY KEY,owner_id text NOT NULL,contact_id text NOT NULL,draft_id text,idempotency_key text,
 recipient_email text NOT NULL,sender_email text NOT NULL,subject text NOT NULL,body text NOT NULL,status text NOT NULL,
 provider_message_id text,last_event text NOT NULL,sent_at text NOT NULL,updated_at text NOT NULL,attachment_name text
);
CREATE INDEX IF NOT EXISTS messages_owner_idx ON mail_messages(owner_id);
CREATE INDEX IF NOT EXISTS messages_recipient_idx ON mail_messages(owner_id,recipient_email);
CREATE UNIQUE INDEX IF NOT EXISTS messages_owner_key_uidx ON mail_messages(owner_id,idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS messages_owner_draft_uidx ON mail_messages(owner_id,draft_id);
CREATE TABLE IF NOT EXISTS mail_settings (
 owner_id text PRIMARY KEY,sender_name text NOT NULL,sender_email text NOT NULL,reply_to text NOT NULL,checked_at text,
 sender_verified text NOT NULL DEFAULT 'false',domain_authenticated text NOT NULL DEFAULT 'false',connection_error text
);
