export type ContactBasis = "requested" | "conversation" | "opt_in" | "unverified";
export type ContactStatus = "active" | "closed" | "won" | "do_not_contact";
export type PipelineStage = "new" | "replied" | "interested" | "proposal";
export type Contact = {
  id: string; name: string; company: string; email: string; basis: ContactBasis;
  evidence: string; status: ContactStatus; notes: string; createdAt: string;
  pipelineStage: PipelineStage; nextActionOn: string | null; followUpsPaused: boolean;
  lastReplyAt: string | null; replyNote: string;
};
export type Draft = {
  id: string; contactId: string; subject: string; body: string; createdAt: string; updatedAt: string;
};
export type MessageStatus = "submitting" | "accepted" | "delivered" | "deferred" | "bounced" | "blocked" | "complaint" | "unsubscribed" | "unknown" | "replied" | "historical_sent" | "failed";
export type Message = {
  id: string; contactId: string; subject: string; body: string; status: MessageStatus;
  recipientEmail: string; senderEmail: string;
  providerMessageId: string | null; lastEvent: string; sentAt: string; updatedAt: string;
  attachmentName: string | null;
};
export type MailSettings = { senderName: string; senderEmail: string; replyTo: string };
export type Connection = {
  configured: boolean; checkedAt: string | null; senderVerified: boolean; domainAuthenticated: boolean;
  senderMode: "brevo_rewrite" | "authenticated_domain"; warning: string | null;
  error: string | null;
};
export type Workspace = {
  contacts: Contact[]; drafts: Draft[]; messages: Message[]; settings: MailSettings; connection: Connection;
};
export const DEFAULT_SETTINGS: MailSettings = {
  senderName: "Abdullah | Gazi Dev", senderEmail: "example.sender@gmail.com", replyTo: "example.sender@gmail.com",
};
