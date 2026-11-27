import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

const code = ts.transpileModule(await readFile(new URL("../lib/outreach.ts", import.meta.url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { getContactProgress, getOutreachSummary, getSenderStats, lagosDay } = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
const settings = { senderName: "Abdullah | Gazi Dev", senderEmail: "owner@gmail.com", replyTo: "owner@gmail.com" };
const contact = (overrides = {}) => ({ id: "a", name: "Client A", company: "A Ltd", email: "client@example.com", basis: "requested", evidence: "Requested a proposal", status: "active", notes: "", createdAt: "2026-11-01T12:00:00Z", pipelineStage: "new", nextActionOn: null, followUpsPaused: false, lastReplyAt: null, replyNote: "", ...overrides });
const message = (overrides = {}) => ({ id: crypto.randomUUID(), contactId: "a", recipientEmail: "client@example.com", senderEmail: settings.senderEmail, subject: "Website proposal", body: "Requested proposal", status: "accepted", providerMessageId: "<test@example.com>", lastEvent: "Accepted", sentAt: "2026-11-06T23:30:00Z", updatedAt: "2026-11-06T23:30:00Z", attachmentName: null, ...overrides });
const draft = (overrides = {}) => ({ id: "draft-a", contactId: "a", subject: "Website proposal", body: "A draft", createdAt: "2026-11-09T12:00:00Z", updatedAt: "2026-11-09T12:00:00Z", ...overrides });

test("initial contact actions distinguish permission checks, drafts and planned first emails", () => {
  assert.equal(getContactProgress(contact({ basis: "unverified" }), [], [], "2026-11-10").action, "verify_contact");
  assert.equal(getContactProgress(contact(), [], [], "2026-11-10").action, "draft_initial");
  const saved = getContactProgress(contact(), [draft()], [], "2026-11-10");
  assert.equal(saved.stage, "drafted"); assert.equal(saved.action, "review_draft"); assert.equal(saved.sentCount, 0);
  const planned = contact({ nextActionOn: "2026-11-12" });
  assert.equal(getContactProgress(planned, [draft()], [], "2026-11-10").action, "wait");
  assert.equal(getContactProgress(planned, [draft()], [], "2026-11-12").action, "review_draft");
});

test("follow-up dates use Lagos calendar days, not delivery-event refresh timestamps", () => {
  assert.equal(lagosDay("2026-11-06T23:30:00Z"), "2026-11-07");
  const first = message({ updatedAt: "2026-11-10T12:00:00Z" });
  const waiting = getContactProgress(contact(), [], [first], "2026-11-10");
  assert.equal(waiting.nextActionOn, "2026-11-11"); assert.equal(waiting.action, "wait");
  const due = getContactProgress(contact(), [draft()], [first], "2026-11-11");
  assert.equal(due.stage, "follow_up_due"); assert.equal(due.due, true); assert.equal(due.overdue, false); assert.equal(due.action, "review_draft");
  assert.equal(getContactProgress(contact(), [], [first], "2026-11-12").overdue, true);
});

test("second touch suggests seven days; three touches stop further automatic reminders", () => {
  const rows = [message({ sentAt: "2026-11-01T10:00:00Z" }), message({ sentAt: "2026-11-05T10:00:00Z" })];
  const second = getContactProgress(contact(), [], rows, "2026-11-10");
  assert.equal(second.nextActionOn, "2026-11-12"); assert.equal(second.followUpsSent, 1);
  rows.push(message({ sentAt: "2026-11-12T10:00:00Z" }));
  const complete = getContactProgress(contact(), [], rows, "2026-11-25");
  assert.equal(complete.nextActionOn, null); assert.equal(complete.action, "none"); assert.equal(complete.followUpsSent, 2);
  const explicit = getContactProgress(contact({ nextActionOn: "2026-11-30" }), [], rows, "2026-11-30");
  assert.equal(explicit.action, "draft_follow_up");
});

test("uncertain, pending and deferred delivery never produce a follow-up reminder", () => {
  for (const status of ["unknown", "submitting", "deferred"]) {
    const row = message({ status, providerMessageId: status === "deferred" ? "<test@example.com>" : null });
    const result = getContactProgress(contact({ nextActionOn: "2026-11-01" }), [], [row], "2026-11-10");
    assert.equal(result.stage, "needs_review"); assert.equal(result.action, "check_delivery"); assert.equal(result.nextActionOn, null); assert.equal(result.due, false);
    assert.equal(result.attentionMessage.id, row.id);
  }
  const failed = getContactProgress(contact(), [], [message({ status: "failed", providerMessageId: null })], "2026-11-10");
  assert.equal(failed.sentCount, 0); assert.equal(failed.failedCount, 1); assert.equal(failed.action, "check_delivery");
});

test("recorded replies keep delivery counts and stop the default cadence; manual dates remain possible", () => {
  const replied = contact({ pipelineStage: "replied", lastReplyAt: "2026-11-09T10:00:00Z", replyNote: "Asked for a quote" });
  const result = getContactProgress(replied, [], [message({ status: "delivered" })], "2026-11-10");
  assert.equal(result.replyRecorded, true); assert.equal(result.deliveredCount, 1); assert.equal(result.sentCount, 1); assert.equal(result.nextActionOn, null); assert.equal(result.stage, "replied");
  const scheduled = getContactProgress({ ...replied, nextActionOn: "2026-11-10" }, [], [message()], "2026-11-10");
  assert.equal(scheduled.action, "draft_follow_up"); assert.equal(scheduled.stage, "replied");
  const proposal = getContactProgress(contact({ pipelineStage: "proposal" }), [], [message({ status: "delivered" })], "2026-11-15");
  assert.equal(proposal.replyRecorded, false); assert.equal(proposal.stage, "proposal"); assert.equal(proposal.action, "draft_follow_up");
});

test("closed, won, opted-out and paused records do not generate due reminders", () => {
  for (const status of ["closed", "won", "do_not_contact"]) {
    const result = getContactProgress(contact({ status, nextActionOn: "2026-11-01" }), [], [message()], "2026-11-10");
    assert.equal(result.due, false); assert.equal(result.nextActionOn, null); assert.equal(result.stage, status);
  }
  for (const status of ["bounced", "blocked", "complaint", "unsubscribed"]) {
    assert.equal(getContactProgress(contact(), [], [message({ status })], "2026-11-10").stage, "do_not_contact");
  }
  const paused = getContactProgress(contact({ followUpsPaused: true, nextActionOn: "2026-11-01" }), [draft()], [message()], "2026-11-10");
  assert.equal(paused.due, false); assert.equal(paused.nextActionOn, null); assert.equal(paused.action, "review_draft");
});

test("historical reported sends and sender snapshots are separate from Brevo acceptance", () => {
  const rows = [message({ status: "delivered" }), message({ senderEmail: "support@example.com", providerMessageId: null, status: "historical_sent", sentAt: "2026-11-01" })];
  const result = getContactProgress(contact(), [], rows, "2026-11-10");
  assert.equal(result.sentCount, 1); assert.equal(result.reportedSentCount, 1); assert.equal(result.deliveredCount, 1); assert.equal(result.touchCount, 2);
  const senders = getSenderStats(rows, settings.senderEmail, 2);
  assert.equal(senders[0].toSend, 2); assert.equal(senders[0].sent, 1); assert.equal(senders[1].toSend, 0); assert.equal(senders[1].sent, 0); assert.equal(senders[1].reportedSent, 1);
  const historyReply = getContactProgress(contact(), [], [message({ status: "replied", providerMessageId: null })], "2026-11-10");
  assert.equal(historyReply.sentCount, 0); assert.equal(historyReply.replyRecorded, true); assert.equal(historyReply.nextActionOn, null);
});

test("dashboard totals count pending drafts, actual sends, contacts with replies and prioritised next steps", () => {
  const workspace = { settings, contacts: [contact(), contact({ id: "b", name: "Second", email: "second@example.com" }), contact({ id: "c", name: "Third", email: "third@example.com", pipelineStage: "replied", lastReplyAt: "2026-11-10T10:00:00Z" })], drafts: [draft()], messages: [message({ sentAt: "2026-11-01T10:00:00Z" }), message({ contactId: "b", recipientEmail: "second@example.com", status: "unknown", providerMessageId: null })], connection: {} };
  const result = getOutreachSummary(workspace, "2026-11-10");
  assert.equal(result.draftCount, 1); assert.equal(result.sentCount, 1); assert.equal(result.deliveredCount, 0); assert.equal(result.repliedContacts, 1); assert.equal(result.followUpsDue, 1); assert.equal(result.needsReview, 1);
  assert.equal(result.rows[0].contact.id, "b"); assert.equal(result.rows[1].contact.id, "a"); assert.equal(result.stageCounts.follow_up_due, 1);
});

test("current recipient suppression matches backend even after contacts change address", () => {
  const old = message({ contactId: "old-contact", recipientEmail: "client@example.com", status: "complaint" });
  const reassigned = getContactProgress(contact(), [], [old], "2026-11-10");
  assert.equal(reassigned.eligible, false); assert.equal(reassigned.stage, "do_not_contact");
  const edited = getContactProgress(contact({ email: "new@example.com" }), [], [message({ status: "bounced" })], "2026-11-10");
  assert.equal(edited.eligible, true); assert.equal(edited.stage, "new"); assert.equal(edited.action, "draft_initial");
  assert.equal(edited.sentCount, 1); assert.equal(edited.addressTouchCount, 0); assert.equal(edited.nextActionOn, null);
  const previousContactSend = getContactProgress(contact(), [], [message({ contactId: "previous-contact" })], "2026-11-15");
  assert.equal(previousContactSend.sentCount, 0); assert.equal(previousContactSend.stage, "new"); assert.equal(previousContactSend.action, "draft_initial");
});

test("a due conversation without outgoing history asks for a reply, not a first cold email", () => {
  const replied = contact({ lastReplyAt: "2026-11-09T12:00:00Z", pipelineStage: "replied", nextActionOn: "2026-11-10" });
  const progress = getContactProgress(replied, [], [], "2026-11-10");
  assert.equal(progress.action, "respond"); assert.equal(progress.actionLabel, "Write a reply"); assert.equal(progress.due, true);
  const workspace = { settings, contacts: [replied], drafts: [], messages: [], connection: {} };
  assert.equal(getOutreachSummary(workspace, "2026-11-10").actionsDue, 1);
});
