import type { Contact, Draft, MailSettings, Message, Workspace, Connection } from "./types";
import { DEFAULT_SETTINGS } from "./types";
import type { Context } from "./server";
import { ApiError, assertSendable, email, isSuppressed, mapBrevoEvent, record, text, validateAttachment, validateContact, validateDraft, validateSettings } from "./validation";
import { checkBrevo, getBrevoEvents, sendBrevo } from "./brevo";
import { connectionReady, senderConnectionDetails, usesBrevoRewrite } from "./sender";

const CONTACT = `id, name, company, email, basis, evidence, status, notes, created_at AS createdAt, pipeline_stage AS pipelineStage, next_action_on AS nextActionOn, follow_ups_paused AS followUpsPaused, last_reply_at AS lastReplyAt, reply_note AS replyNote`;
type ContactRow = Omit<Contact, "followUpsPaused"> & { followUpsPaused: number };
function publicContact(row: ContactRow): Contact { return { ...row, followUpsPaused: row.followUpsPaused === 1 }; }
const DRAFT = `id, contact_id AS contactId, subject, body, created_at AS createdAt, updated_at AS updatedAt`;
const MESSAGE = `id, contact_id AS contactId, recipient_email AS recipientEmail, sender_email AS senderEmail, subject, body, status, provider_message_id AS providerMessageId, last_event AS lastEvent, sent_at AS sentAt, updated_at AS updatedAt, attachment_name AS attachmentName`;
type MessageRow = Message & { draftId: string | null; idempotencyKey: string | null };
const MESSAGE_INTERNAL = `${MESSAGE}, draft_id AS draftId, idempotency_key AS idempotencyKey`;
const now = () => new Date().toISOString();
const id = () => crypto.randomUUID();

async function contactById(ctx: Context, contactId: string): Promise<Contact> {
  const row = await ctx.db.prepare(`SELECT ${CONTACT} FROM mail_contacts WHERE owner_id = ? AND id = ?`).bind(ctx.ownerId, contactId).first<ContactRow>();
  if (!row) throw new ApiError(404, "Contact not found.");
  return publicContact(row);
}
async function draftById(ctx: Context, draftId: string): Promise<Draft> {
  const row = await ctx.db.prepare(`SELECT ${DRAFT} FROM mail_drafts WHERE owner_id = ? AND id = ?`).bind(ctx.ownerId, draftId).first<Draft>();
  if (!row) throw new ApiError(404, "Draft not found.");
  return row;
}
async function messageById(ctx: Context, messageId: string): Promise<MessageRow> {
  const row = await ctx.db.prepare(`SELECT ${MESSAGE_INTERNAL} FROM mail_messages WHERE owner_id = ? AND id = ?`).bind(ctx.ownerId, messageId).first<MessageRow>();
  if (!row) throw new ApiError(404, "Message not found.");
  return row;
}
function publicMessage(row: MessageRow): Message {
  return { id: row.id, contactId: row.contactId, recipientEmail: row.recipientEmail, senderEmail: row.senderEmail, subject: row.subject, body: row.body, status: row.status, providerMessageId: row.providerMessageId, lastEvent: row.lastEvent, sentAt: row.sentAt, updatedAt: row.updatedAt, attachmentName: row.attachmentName };
}
type SettingsRow = MailSettings & { checkedAt: string | null; senderVerified: string; domainAuthenticated: string; connectionError: string | null };
async function settingsRow(ctx: Context) {
  return ctx.db.prepare(`SELECT sender_name AS senderName, sender_email AS senderEmail, reply_to AS replyTo, checked_at AS checkedAt, sender_verified AS senderVerified, domain_authenticated AS domainAuthenticated, connection_error AS connectionError FROM mail_settings WHERE owner_id = ?`).bind(ctx.ownerId).first<SettingsRow>();
}
export async function getSettings(ctx: Context): Promise<MailSettings> {
  const row = await settingsRow(ctx);
  return row ? { senderName: row.senderName, senderEmail: row.senderEmail, replyTo: row.replyTo } : { ...DEFAULT_SETTINGS };
}
export async function workspace(ctx: Context): Promise<Workspace> {
  const [contacts, drafts, messages, saved] = await Promise.all([
    ctx.db.prepare(`SELECT ${CONTACT} FROM mail_contacts WHERE owner_id = ? ORDER BY created_at DESC`).bind(ctx.ownerId).all<ContactRow>(),
    ctx.db.prepare(`SELECT ${DRAFT} FROM mail_drafts WHERE owner_id = ? AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.owner_id = mail_drafts.owner_id AND m.draft_id = mail_drafts.id) ORDER BY updated_at DESC`).bind(ctx.ownerId).all<Draft>(),
    ctx.db.prepare(`SELECT ${MESSAGE} FROM mail_messages WHERE owner_id = ? ORDER BY sent_at DESC`).bind(ctx.ownerId).all<Message>(),
    settingsRow(ctx),
  ]);
  return {
    contacts: contacts.results.map(publicContact), drafts: drafts.results, messages: messages.results,
    settings: saved ? { senderName: saved.senderName, senderEmail: saved.senderEmail, replyTo: saved.replyTo } : { ...DEFAULT_SETTINGS },
    connection: { configured: !!ctx.apiKey, checkedAt: saved?.checkedAt ?? null, senderVerified: !!ctx.apiKey && saved?.senderVerified === "true", domainAuthenticated: !!ctx.apiKey && saved?.domainAuthenticated === "true" && senderConnectionDetails(saved.senderEmail).senderMode === "authenticated_domain", ...senderConnectionDetails(saved?.senderEmail ?? DEFAULT_SETTINGS.senderEmail), error: !ctx.apiKey ? "Add the Brevo server secret to connect sending." : saved?.connectionError ?? null },
  };
}
export async function createContact(ctx: Context, payload: unknown): Promise<Contact> {
  const data = validateContact(payload); const contactId = id(); const createdAt = now();
  const exists = await ctx.db.prepare("SELECT id FROM mail_contacts WHERE owner_id = ? AND email = ?").bind(ctx.ownerId, data.email).first();
  if (exists) throw new ApiError(409, "This email address is already in your contacts.");
  await ctx.db.prepare("INSERT INTO mail_contacts (id, owner_id, name, company, email, basis, evidence, status, notes, created_at, pipeline_stage, next_action_on, follow_ups_paused, last_reply_at, reply_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(contactId, ctx.ownerId, data.name, data.company, data.email, data.basis, data.evidence, data.status, data.notes, createdAt, data.pipelineStage, data.nextActionOn, Number(data.followUpsPaused), data.lastReplyAt, data.replyNote).run();
  return { id: contactId, ...data, createdAt };
}
export async function patchContact(ctx: Context, contactId: string, payload: unknown): Promise<Contact> {
  const prior = await contactById(ctx, contactId); const data = validateContact(payload, prior);
  const duplicate = await ctx.db.prepare("SELECT id FROM mail_contacts WHERE owner_id = ? AND email = ? AND id != ?").bind(ctx.ownerId, data.email, contactId).first();
  if (duplicate) throw new ApiError(409, "This email address is already in your contacts.");
  const blocked = await ctx.db.prepare("SELECT id FROM mail_messages WHERE owner_id = ? AND recipient_email = ? AND status IN ('bounced', 'blocked', 'complaint', 'unsubscribed') LIMIT 1").bind(ctx.ownerId, data.email).first();
  if (blocked && data.status !== "do_not_contact") throw new ApiError(409, "This email has a delivery suppression. It must stay marked do not contact.");
  await ctx.db.prepare("UPDATE mail_contacts SET name = ?, company = ?, email = ?, basis = ?, evidence = ?, status = ?, notes = ?, pipeline_stage = ?, next_action_on = ?, follow_ups_paused = ?, last_reply_at = ?, reply_note = ? WHERE owner_id = ? AND id = ?").bind(data.name, data.company, data.email, data.basis, data.evidence, data.status, data.notes, data.pipelineStage, data.nextActionOn, Number(data.followUpsPaused), data.lastReplyAt, data.replyNote, ctx.ownerId, contactId).run();
  return { ...prior, ...data };
}
export async function deleteContact(ctx: Context, contactId: string) {
  await contactById(ctx, contactId);
  const linked = await ctx.db.prepare("SELECT id FROM mail_messages WHERE owner_id = ? AND contact_id = ? LIMIT 1").bind(ctx.ownerId, contactId).first();
  if (linked) throw new ApiError(409, "This contact has message history. Keep the history and close the contact instead.");
  await ctx.db.batch([
    ctx.db.prepare("DELETE FROM mail_drafts WHERE owner_id = ? AND contact_id = ? AND NOT EXISTS (SELECT 1 FROM mail_messages WHERE owner_id = ? AND contact_id = ?)").bind(ctx.ownerId, contactId, ctx.ownerId, contactId),
    ctx.db.prepare("DELETE FROM mail_contacts WHERE owner_id = ? AND id = ? AND NOT EXISTS (SELECT 1 FROM mail_messages WHERE owner_id = ? AND contact_id = ?)").bind(ctx.ownerId, contactId, ctx.ownerId, contactId),
  ]);
  return { ok: true };
}
export async function saveDraft(ctx: Context, payload: unknown): Promise<Draft> {
  const data = validateDraft(payload); await contactById(ctx, data.contactId); const updatedAt = now();
  if (data.id) {
    await draftById(ctx, data.id);
    const linked = await ctx.db.prepare("SELECT id FROM mail_messages WHERE owner_id = ? AND draft_id = ?").bind(ctx.ownerId, data.id).first();
    if (linked) throw new ApiError(409, "This draft has already been submitted. Create a new draft for a new message.");
    await ctx.db.prepare("UPDATE mail_drafts SET contact_id = ?, subject = ?, body = ?, updated_at = ? WHERE owner_id = ? AND id = ? AND NOT EXISTS (SELECT 1 FROM mail_messages WHERE owner_id = ? AND draft_id = ?)").bind(data.contactId, data.subject, data.body, updatedAt, ctx.ownerId, data.id, ctx.ownerId, data.id).run();
    return draftById(ctx, data.id);
  }
  const draftId = id();
  await ctx.db.prepare("INSERT INTO mail_drafts (id, owner_id, contact_id, subject, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(draftId, ctx.ownerId, data.contactId, data.subject, data.body, updatedAt, updatedAt).run();
  return { id: draftId, contactId: data.contactId, subject: data.subject, body: data.body, createdAt: updatedAt, updatedAt };
}
export async function deleteDraft(ctx: Context, draftId: string) {
  await draftById(ctx, draftId);
  await ctx.db.prepare("DELETE FROM mail_drafts WHERE owner_id = ? AND id = ?").bind(ctx.ownerId, draftId).run();
  return { ok: true };
}
export async function saveSettings(ctx: Context, payload: unknown): Promise<MailSettings> {
  const data = validateSettings(payload);
  await ctx.db.prepare("INSERT INTO mail_settings (owner_id, sender_name, sender_email, reply_to, sender_verified, domain_authenticated) VALUES (?, ?, ?, ?, 'false', 'false') ON CONFLICT(owner_id) DO UPDATE SET sender_name = excluded.sender_name, sender_email = excluded.sender_email, reply_to = excluded.reply_to, sender_verified = 'false', domain_authenticated = 'false', checked_at = NULL, connection_error = NULL").bind(ctx.ownerId, data.senderName, data.senderEmail, data.replyTo).run();
  return data;
}
async function storeConnection(ctx: Context, settings: MailSettings, connection: Connection) {
  // Store only if settings still match; a concurrent edit must not inherit verification.
  await ctx.db.prepare("INSERT INTO mail_settings (owner_id, sender_name, sender_email, reply_to, checked_at, sender_verified, domain_authenticated, connection_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id) DO UPDATE SET checked_at = excluded.checked_at, sender_verified = excluded.sender_verified, domain_authenticated = excluded.domain_authenticated, connection_error = excluded.connection_error WHERE mail_settings.sender_email = excluded.sender_email AND mail_settings.sender_name = excluded.sender_name AND mail_settings.reply_to = excluded.reply_to").bind(ctx.ownerId, settings.senderName, settings.senderEmail, settings.replyTo, connection.checkedAt, String(connection.senderVerified), String(connection.domainAuthenticated), connection.error).run();
}
export async function checkConnection(ctx: Context): Promise<Connection> {
  const settings = validateSettings(await getSettings(ctx));
  const connection = await checkBrevo(ctx.apiKey, settings);
  await storeConnection(ctx, settings, connection);
  return connection;
}
async function existingSend(ctx: Context, draftId: string, key: string): Promise<MessageRow | null> {
  const row = await ctx.db.prepare(`SELECT ${MESSAGE_INTERNAL} FROM mail_messages WHERE owner_id = ? AND (draft_id = ? OR idempotency_key = ?) LIMIT 1`).bind(ctx.ownerId, draftId, key).first<MessageRow>();
  if (row && row.draftId !== draftId) throw new ApiError(409, "This send key belongs to a different draft. Create a fresh key for that message.");
  return row;
}
export async function sendMessage(ctx: Context, payload: unknown): Promise<Message> {
  const data = record(payload);
  if (data.confirmed !== true) throw new ApiError(400, "Review and manually confirm this individual message before sending.");
  const draftId = text(data.draftId, "Draft id", 100, true); const key = text(data.idempotencyKey, "Send key", 100, true);
  if (!/^[a-zA-Z0-9-]{16,100}$/.test(key)) throw new ApiError(400, "Use a unique send key of 16–100 letters, numbers, or hyphens.");
  const attachment = validateAttachment(data.attachment);
  const existing = await existingSend(ctx, draftId, key);
  if (existing) return publicMessage(existing);
  if (!ctx.apiKey) throw new ApiError(503, "Connect Brevo with a server API key before sending.");
  const draft = await draftById(ctx, draftId); validateDraft(draft);
  const contact = await contactById(ctx, draft.contactId); assertSendable(contact);
  const reviewedAt = text(data.reviewedDraftUpdatedAt, "Reviewed draft timestamp", 80, true);
  const reviewedRecipient = email(data.reviewedRecipientEmail, "Reviewed recipient");
  const reviewedSettings = validateSettings(data.reviewedSettings);
  if (reviewedAt !== draft.updatedAt || reviewedRecipient !== contact.email) throw new ApiError(409, "The draft or recipient changed after review. Review the message again before sending.");
  const suppression = await ctx.db.prepare("SELECT id FROM mail_messages WHERE owner_id = ? AND recipient_email = ? AND status IN ('bounced', 'blocked', 'complaint', 'unsubscribed') LIMIT 1").bind(ctx.ownerId, contact.email).first();
  if (suppression) throw new ApiError(409, "Sending to this email is suppressed because of an earlier delivery or opt-out event.");
  const settings = validateSettings(await getSettings(ctx));
  if (settings.senderName !== reviewedSettings.senderName || settings.senderEmail !== reviewedSettings.senderEmail || settings.replyTo !== reviewedSettings.replyTo) throw new ApiError(409, "Sender settings changed after review. Review the message again before sending.");
  const connection = await checkBrevo(ctx.apiKey, settings);
  await storeConnection(ctx, settings, connection);
  if (!connectionReady(connection)) throw new ApiError(409, connection.error ?? "Verify your sender and complete the applicable Brevo sender setup before sending.");
  const messageId = id(); const timestamp = now();
  // One atomic, persistent claim per owner+draft and owner+key. It happens before the network send.
  // The SELECT also rechecks mutable contact/draft/suppression state after the provider lookup.
  const claim = await ctx.db.prepare(`INSERT OR IGNORE INTO mail_messages (id, owner_id, contact_id, draft_id, idempotency_key, recipient_email, sender_email, subject, body, status, provider_message_id, last_event, sent_at, updated_at, attachment_name)
    SELECT ?, ?, c.id, d.id, ?, c.email, ?, d.subject, d.body, 'submitting', NULL, 'Submission started. Do not resend while its outcome is pending.', ?, ?, ?
    FROM mail_drafts d JOIN mail_contacts c ON c.id = d.contact_id AND c.owner_id = d.owner_id
    WHERE d.owner_id = ? AND d.id = ? AND d.subject = ? AND d.body = ? AND d.updated_at = ?
      AND c.id = ? AND c.email = ? AND c.status = 'active' AND c.basis IN ('requested', 'conversation', 'opt_in') AND c.evidence = ? AND LENGTH(TRIM(c.evidence)) > 0
      AND EXISTS (SELECT 1 FROM mail_settings s WHERE s.owner_id = ? AND s.sender_name = ? AND s.sender_email = ? AND s.reply_to = ?)
      AND NOT EXISTS (SELECT 1 FROM mail_messages m WHERE m.owner_id = ? AND m.recipient_email = c.email AND m.status IN ('bounced', 'blocked', 'complaint', 'unsubscribed'))`).bind(messageId, ctx.ownerId, key, settings.senderEmail, timestamp, timestamp, attachment?.name ?? null, ctx.ownerId, draftId, draft.subject, draft.body, draft.updatedAt, contact.id, contact.email, contact.evidence, ctx.ownerId, settings.senderName, settings.senderEmail, settings.replyTo, ctx.ownerId).run();
  if (claim.meta.changes !== 1) {
    const raced = await existingSend(ctx, draftId, key);
    if (raced) return publicMessage(raced);
    throw new ApiError(409, "The contact or draft changed during verification. Review it and try again.");
  }
  const outcome = await sendBrevo(ctx.apiKey, settings, contact, draft.subject, draft.body, key, attachment);
  const statements = [ctx.db.prepare("UPDATE mail_messages SET status = ?, provider_message_id = ?, last_event = ?, updated_at = ? WHERE owner_id = ? AND id = ? AND status = 'submitting'").bind(outcome.status, outcome.providerMessageId, outcome.lastEvent, now(), ctx.ownerId, messageId)];
  // A successful submission consumes only the reminder reviewed with this contact.
  // A date changed during the provider request belongs to the user's next action.
  if (outcome.status === "accepted") statements.push(ctx.db.prepare("UPDATE mail_contacts SET next_action_on = NULL WHERE owner_id = ? AND id = ? AND next_action_on IS ?").bind(ctx.ownerId, contact.id, contact.nextActionOn));
  await ctx.db.batch(statements);
  return publicMessage(await messageById(ctx, messageId));
}
export async function refreshMessage(ctx: Context, messageId: string): Promise<Message> {
  const message = await messageById(ctx, messageId);
  if (!message.providerMessageId) throw new ApiError(409, "This message has no Brevo message ID. Its delivery cannot be checked here; review your provider logs for an uncertain send.");
  if (!ctx.apiKey) throw new ApiError(503, "Connect Brevo before refreshing delivery events.");
  let events;
  try { events = await getBrevoEvents(ctx.apiKey, message.providerMessageId, message.recipientEmail); }
  catch { throw new ApiError(502, "Brevo delivery events could not be read. The existing message status has been kept."); }
  const mapped = events.map((event) => ({ ...event, status: mapBrevoEvent(event.event) })).filter((event) => event.status !== null);
  // Suppression wins over later delivery/engagement and is never automatically lifted.
  const suppression = mapped.find((event) => event.status && isSuppressed(event.status));
  const latest = suppression ?? mapped.sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0];
  let status = message.status;
  let lastEvent = message.lastEvent;
  if (latest && (!isSuppressed(message.status) || isSuppressed(latest.status!))) {
    status = latest.status!;
    lastEvent = `${latest.event} at ${latest.date}${status === "delivered" ? ". Recipient server accepted it; inbox placement and reading are not confirmed." : ""}`;
  } else if (events.length && !mapped.length) lastEvent = "Brevo reports engagement events only. Opens and clicks do not establish that a person read the message.";
  else if (!events.length) lastEvent = "No delivery events were returned within Brevo's available reporting window. Previous status kept.";
  if (usesBrevoRewrite(message.senderEmail) && !lastEvent.includes("Brevo may replace the actual From")) lastEvent += ` Requested sender: ${message.senderEmail}; Brevo may replace the actual From address with one on its managed domain.`;
  const statements = [ctx.db.prepare("UPDATE mail_messages SET status = ?, last_event = ?, updated_at = ? WHERE owner_id = ? AND id = ?").bind(status, lastEvent, now(), ctx.ownerId, messageId)];
  if (isSuppressed(status)) statements.push(ctx.db.prepare("UPDATE mail_contacts SET status = 'do_not_contact' WHERE owner_id = ? AND email = ?").bind(ctx.ownerId, message.recipientEmail));
  await ctx.db.batch(statements);
  return publicMessage(await messageById(ctx, messageId));
}

async function historyId(owner: string, label: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${owner}:${label}`));
  return `history-${Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
export async function importHistory(ctx: Context): Promise<Workspace> {
  const timestamp = now();
  const entries = [
  {
    "key": "example-agency",
    "email": "hiring@example.com",
    "name": "Alex Example",
    "company": "Example Agency",
    "status": "active",
    "sentAt": "2026-01-01",
    "messageStatus": "historical_sent",
    "subject": "Example project enquiry",
    "body": "Fictional sample correspondence for demonstrating the history import.",
    "evidence": "Fictional demonstration record.",
    "event": "Sample historical record; not a provider delivery event.",
    "notes": "Example data only."
  },
  {
    "key": "example-closed",
    "email": "team@example.org",
    "name": "Example Studio Team",
    "company": "Example Studio",
    "status": "closed",
    "sentAt": "2026-01-02",
    "messageStatus": "replied",
    "subject": "Example closed enquiry",
    "body": "Fictional sample correspondence for demonstrating a closed enquiry.",
    "evidence": "Fictional demonstration record.",
    "event": "In this fictional example the team selected other candidates.",
    "notes": "Example data only."
  }
];
  for (const entry of entries) {
    const contactId = await historyId(ctx.ownerId, `contact-${entry.key}`);
    const messageId = await historyId(ctx.ownerId, `message-${entry.key}`);
    await ctx.db.batch([
      ctx.db.prepare("INSERT OR IGNORE INTO mail_contacts (id, owner_id, name, company, email, basis, evidence, status, notes, created_at) VALUES (?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?)").bind(contactId, ctx.ownerId, entry.name, entry.company, entry.email, entry.evidence, entry.status, entry.notes, timestamp),
      ...(entry.key === "example-closed" ? [ctx.db.prepare("UPDATE mail_contacts SET status = 'closed' WHERE owner_id = ? AND email = ? AND status != 'do_not_contact'").bind(ctx.ownerId, entry.email)] : []),
      ctx.db.prepare("INSERT OR IGNORE INTO mail_messages (id, owner_id, contact_id, draft_id, idempotency_key, recipient_email, sender_email, subject, body, status, provider_message_id, last_event, sent_at, updated_at, attachment_name) SELECT ?, ?, id, NULL, NULL, ?, 'support@randompicksng.com', ?, ?, ?, NULL, ?, ?, ?, NULL FROM mail_contacts WHERE owner_id = ? AND email = ?").bind(messageId, ctx.ownerId, entry.email, entry.subject, entry.body, entry.messageStatus, entry.event, entry.sentAt, timestamp, ctx.ownerId, entry.email),
    ]);
  }
  return workspace(ctx);
}
