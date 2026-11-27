import type { Contact, MailSettings, MessageStatus } from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); this.name = "ApiError"; }
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "A JSON object is required.");
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string, max: number, required = false): string {
  if (typeof value !== "string") throw new ApiError(400, `${label} must be text.`);
  const result = value.trim();
  if (result.length > max || (required && !result)) throw new ApiError(400, `${label} ${required ? "is required and " : ""}must be at most ${max} characters.`);
  if (result.includes("\u0000")) throw new ApiError(400, `${label} contains an invalid character.`);
  return result;
}
export function email(value: unknown, label = "Email"): string {
  const result = text(value, label, 254, true).toLowerCase();
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(result)) throw new ApiError(400, `${label} must be a single valid email address.`);
  return result;
}
export function validateSettings(value: unknown): MailSettings {
  const data = record(value);
  const settings = { senderName: text(data.senderName, "Sender name", 100, true), senderEmail: email(data.senderEmail, "From address"), replyTo: email(data.replyTo, "Reply-to address") };
  if (/[\r\n]/.test(settings.senderName)) throw new ApiError(400, "Sender name must be one line.");
  return settings;
}
function calendarDate(value: unknown, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApiError(400, `${label} must be a valid YYYY-MM-DD date or null.`);
  const [year, month, day] = value.split("-").map(Number);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) throw new ApiError(400, `${label} must be a valid calendar date.`);
  return value;
}
function replyInstant(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) || !Number.isFinite(Date.parse(value))) throw new ApiError(400, "Reply time must be a valid ISO timestamp with a timezone or null.");
  calendarDate(value.slice(0, 10), "Reply date");
  return value;
}
export function validateContact(value: unknown, prior?: Contact): Omit<Contact, "id" | "createdAt"> {
  const data = { ...(prior ?? {}), ...record(value) };
  const basis = data.basis ?? "unverified";
  const status = data.status ?? "active";
  const pipelineStage = data.pipelineStage === undefined ? "new" : data.pipelineStage;
  const followUpsPaused = data.followUpsPaused === undefined ? false : data.followUpsPaused;
  if (!["requested", "conversation", "opt_in", "unverified"].includes(String(basis))) throw new ApiError(400, "Select a valid reason for contact.");
  if (!["active", "closed", "won", "do_not_contact"].includes(String(status))) throw new ApiError(400, "Select a valid contact status.");
  if (typeof pipelineStage !== "string" || !["new", "replied", "interested", "proposal"].includes(pipelineStage)) throw new ApiError(400, "Select a valid pipeline stage.");
  if (typeof followUpsPaused !== "boolean") throw new ApiError(400, "Follow-up pause must be true or false.");
  return { name: text(data.name, "Name", 120, true), company: text(data.company ?? "", "Company", 160), email: email(data.email), basis: basis as Contact["basis"], evidence: text(data.evidence ?? "", "Contact evidence", 2500), status: status as Contact["status"], notes: text(data.notes ?? "", "Notes", 5000), pipelineStage: pipelineStage as Contact["pipelineStage"], nextActionOn: calendarDate(data.nextActionOn === undefined ? null : data.nextActionOn, "Next action date"), followUpsPaused, lastReplyAt: replyInstant(data.lastReplyAt === undefined ? null : data.lastReplyAt), replyNote: text(data.replyNote === undefined ? "" : data.replyNote, "Reply note", 5000) };
}
export function validateDraft(value: unknown) {
  const data = record(value);
  const result = { id: data.id === undefined ? undefined : text(data.id, "Draft id", 100, true), contactId: text(data.contactId, "Contact id", 100, true), subject: text(data.subject, "Subject", 180, true), body: text(data.body, "Message", 20000, true) };
  if (/[\r\n]/.test(result.subject)) throw new ApiError(400, "Subject must be one line.");
  return result;
}
export function validateAttachment(value: unknown): { name: string; content: string } | undefined {
  if (value === undefined || value === null) return undefined;
  const data = record(value);
  const name = text(data.name, "Attachment name", 120, true);
  if (!/^[^/\\\r\n]+\.pdf$/i.test(name)) throw new ApiError(400, "Attach a PDF with a plain filename.");
  if (typeof data.content !== "string" || data.content.length > 2796204 || data.content.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.content)) throw new ApiError(400, "The PDF must be valid base64 and at most 2 MB.");
  let decoded: string;
  try { decoded = atob(data.content); } catch { throw new ApiError(400, "The PDF encoding is invalid."); }
  if (!decoded.startsWith("%PDF-") || decoded.length > 2 * 1024 * 1024) throw new ApiError(400, "Attach a valid PDF of at most 2 MB.");
  return { name, content: data.content };
}
export function assertSendable(contact: Contact): void {
  if (contact.status !== "active") throw new ApiError(409, "This contact is closed, won, or marked do not contact. Sending is blocked.");
  if (!["requested", "conversation", "opt_in"].includes(contact.basis) || !contact.evidence.trim()) throw new ApiError(409, "Record an actual request, existing conversation, or opt-in with evidence before sending. A public email address alone is insufficient.");
}
export function mapBrevoEvent(event: string): MessageStatus | null {
  switch (event.toLowerCase().replace(/[-_\s]/g, "")) {
    case "delivered": return "delivered";
    case "deferred": case "softbounce": case "softbounces": return "deferred";
    case "hardbounce": case "hardbounces": case "bounce": case "bounces": return "bounced";
    case "blocked": case "invalid": case "error": return "blocked";
    case "spam": case "complaint": return "complaint";
    case "unsubscribed": case "unsubscribe": return "unsubscribed";
    case "request": case "requests": case "sent": return "accepted";
    default: return null;
  }
}
export function isSuppressed(status: string): boolean { return ["bounced", "blocked", "complaint", "unsubscribed"].includes(status); }
