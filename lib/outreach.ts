import type { Contact, Draft, Message, Workspace } from "./types";

export const STAGE_LABELS = {
  new: "Not contacted", drafted: "Draft saved", awaiting_reply: "Awaiting reply", follow_up_due: "Follow-up due",
  replied: "Replied", interested: "Interested", proposal: "Proposal sent", won: "Won", closed: "Closed",
  do_not_contact: "Do not contact", needs_review: "Check outcome",
} as const;
export type OutreachStage = keyof typeof STAGE_LABELS;
export type NextAction = "verify_contact" | "review_draft" | "draft_initial" | "draft_follow_up" | "wait" | "check_delivery" | "respond" | "none";
export type ContactProgress = {
  contact: Contact; stage: OutreachStage; drafts: Draft[]; messages: Message[]; latestMessage: Message | null; attentionMessage: Message | null;
  sentCount: number; reportedSentCount: number; deliveredCount: number; failedCount: number;
  touchCount: number; addressTouchCount: number; followUpsSent: number; replyRecorded: boolean; lastSentAt: string | null;
  nextActionOn: string | null; due: boolean; overdue: boolean; eligible: boolean;
  action: NextAction; actionLabel: string; reason: string;
};

/** Calendar dates and reminders consistently use the owner's Lagos timezone. */
export function lagosDay(value: string | Date = new Date()): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = (name: string) => parts.find(item => item.type === name)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
const reported = (message: Message) => !message.providerMessageId && ["historical_sent", "replied"].includes(message.status);
const sent = (message: Message) => !!message.providerMessageId;
const blocked = (message: Message) => ["bounced", "blocked", "complaint", "unsubscribed"].includes(message.status);
const latestFirst = (a: { sentAt: string }, b: { sentAt: string }) => (Date.parse(b.sentAt) || 0) - (Date.parse(a.sentAt) || 0);

export function getContactProgress(contact: Contact, allDrafts: Draft[], allMessages: Message[], today = lagosDay()): ContactProgress {
  const drafts = allDrafts.filter(item => item.contactId === contact.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const messages = allMessages.filter(item => item.contactId === contact.id).sort(latestFirst);
  const addressMessages = allMessages.filter(item => item.recipientEmail.toLowerCase() === contact.email.toLowerCase()).sort(latestFirst);
  const sentMessages = messages.filter(sent), reportedMessages = messages.filter(reported);
  const touches = [...sentMessages, ...reportedMessages].sort(latestFirst);
  const addressTouches = touches.filter(item => item.recipientEmail.toLowerCase() === contact.email.toLowerCase());
  const storedStage = contact.pipelineStage ?? "new";
  const replyRecorded = !!contact.lastReplyAt || storedStage === "replied" || messages.some(item => item.status === "replied");
  const eligible = contact.status === "active" && contact.basis !== "unverified" && !!contact.evidence.trim() && !addressMessages.some(blocked);
  const result: ContactProgress = {
    contact, drafts, messages, latestMessage: messages[0] ?? null, attentionMessage: null,
    sentCount: sentMessages.length, reportedSentCount: reportedMessages.length, deliveredCount: messages.filter(item => item.status === "delivered").length,
    failedCount: messages.filter(item => item.status === "failed").length, touchCount: touches.length, addressTouchCount: addressTouches.length, followUpsSent: Math.max(0, touches.length - 1),
    replyRecorded, lastSentAt: touches[0]?.sentAt ?? null, nextActionOn: null, due: false, overdue: false, eligible,
    stage: "new", action: "none", actionLabel: "No action needed", reason: "",
  };
  if (contact.status === "do_not_contact" || addressMessages.some(blocked)) return { ...result, stage: "do_not_contact", reason: "Contacting is stopped for this address." };
  if (contact.status === "won") return { ...result, stage: "won", reason: "Project won. Outreach reminders are stopped." };
  if (contact.status === "closed") return { ...result, stage: "closed", reason: "This contact is closed. Outreach reminders are stopped." };
  const attention = addressMessages.find(item => ["submitting", "unknown"].includes(item.status)) ?? (addressMessages[0] && ["deferred", "failed"].includes(addressMessages[0].status) ? addressMessages[0] : null);
  if (attention) return { ...result, stage: "needs_review", attentionMessage: attention, action: "check_delivery", actionLabel: "Check send outcome", reason: attention.status === "failed" ? "The latest attempt was rejected. Review its error and prepare a fresh draft after fixing the cause." : attention.status === "deferred" ? "Delivery is deferred. Check provider status before deciding on another email." : "A submission is pending or uncertain. Check its activity and provider logs before another email." };
  const stage: OutreachStage = storedStage !== "new" ? storedStage : replyRecorded ? "replied" : addressTouches.length ? "awaiting_reply" : drafts.length ? "drafted" : "new";
  result.stage = stage;
  if (!eligible) return { ...result, action: "verify_contact", actionLabel: "Document contact basis", reason: "Record their request, conversation or permission before sending." };
  if (contact.followUpsPaused) return { ...result, action: drafts.length ? "review_draft" : "none", actionLabel: drafts.length ? "Review saved draft" : "Reminders paused", reason: "Reminders are paused. You can still review a saved draft or write a message when appropriate." };
  const manualDate = contact.nextActionOn;
  const automaticDate = !replyRecorded && addressTouches.length > 0 && addressTouches.length < 3 ? addDays(lagosDay(addressTouches[0].sentAt), addressTouches.length === 1 ? 4 : 7) : null;
  const nextDate = manualDate ?? automaticDate;
  result.nextActionOn = nextDate;
  result.due = !!nextDate && nextDate <= today;
  result.overdue = !!nextDate && nextDate < today;
  if (result.due && addressTouches.length && !replyRecorded && storedStage === "new") result.stage = "follow_up_due";
  if (nextDate && nextDate > today) return { ...result, action: "wait", actionLabel: "Planned", reason: `Next action on ${nextDate}. You can adjust this reminder.` };
  if (drafts.length) return { ...result, action: "review_draft", actionLabel: "Review saved draft", reason: result.due ? "Your reminder is due and a saved draft is waiting for review." : "A saved draft is waiting. Review and confirm the individual email." };
  if (replyRecorded && (!result.due || !addressTouches.length)) return { ...result, action: "respond", actionLabel: result.due ? "Write a reply" : "Review conversation", reason: result.due ? "Your conversation reminder is due. Review the recorded reply and write an appropriate response." : "A reply is recorded. Check the conversation and choose your next step." };
  if (addressTouches.length >= 3 && !manualDate) return { ...result, action: "none", actionLabel: "Sequence complete", reason: "Initial email and two later emails are recorded. No more automatic reminders; set a date only if appropriate." };
  if (addressTouches.length && result.due) return { ...result, stage: replyRecorded || storedStage !== "new" ? stage : "follow_up_due", action: "draft_follow_up", actionLabel: "Draft follow-up", reason: result.overdue ? "This follow-up reminder is overdue." : "This follow-up reminder is due today." };
  if (!addressTouches.length) return { ...result, action: "draft_initial", actionLabel: "Draft first email", reason: "No sent email is recorded for this address." };
  return { ...result, action: "wait", actionLabel: "Awaiting reply", reason: "No follow-up is due yet." };
}

export type SenderStats = { email: string; current: boolean; toSend: number; sent: number; reportedSent: number; delivered: number; failed: number; uncertain: number; recipients: number; lastSentAt: string | null };
export function getSenderStats(messages: Message[], currentSender: string, pendingDraftCount = 0): SenderStats[] {
  const addresses = [...new Set([currentSender, ...messages.map(item => item.senderEmail)])];
  return addresses.map(email => {
    const rows = messages.filter(item => item.senderEmail === email);
    const successful = rows.filter(item => sent(item) || reported(item)).sort(latestFirst);
    return { email, current: email === currentSender, toSend: email === currentSender ? pendingDraftCount : 0, sent: rows.filter(sent).length, reportedSent: rows.filter(reported).length,
      delivered: rows.filter(item => item.status === "delivered").length, failed: rows.filter(item => item.status === "failed").length,
      uncertain: rows.filter(item => ["unknown", "submitting"].includes(item.status)).length,
      recipients: new Set(successful.map(item => item.recipientEmail)).size, lastSentAt: successful[0]?.sentAt ?? null };
  });
}

export function getOutreachSummary(workspace: Workspace, today = lagosDay()) {
  const rows = workspace.contacts.map(contact => getContactProgress(contact, workspace.drafts, workspace.messages, today));
  const stageCounts = Object.fromEntries(Object.keys(STAGE_LABELS).map(stage => [stage, rows.filter(item => item.stage === stage).length])) as Record<OutreachStage, number>;
  const priority = (item: ContactProgress) => item.action === "check_delivery" ? 0 : item.due ? 1 : item.action === "review_draft" ? 2 : item.action === "draft_initial" ? 3 : item.action === "verify_contact" ? 4 : 5;
  rows.sort((a, b) => priority(a) - priority(b) || (a.nextActionOn ?? "9999").localeCompare(b.nextActionOn ?? "9999") || a.contact.name.localeCompare(b.contact.name));
  return { rows, stageCounts, draftCount: workspace.drafts.length, sentCount: workspace.messages.filter(sent).length,
    reportedSentCount: workspace.messages.filter(reported).length, deliveredCount: workspace.messages.filter(item => item.status === "delivered").length,
    repliedContacts: rows.filter(item => item.replyRecorded).length, followUpsDue: rows.filter(item => item.due && item.addressTouchCount > 0).length, actionsDue: rows.filter(item => item.due).length,
    awaitingReply: rows.filter(item => item.stage === "awaiting_reply").length, needsReview: rows.filter(item => item.action === "check_delivery").length,
    senderStats: getSenderStats(workspace.messages, workspace.settings.senderEmail, workspace.drafts.length),
  };
}
