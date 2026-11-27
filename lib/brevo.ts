import type { Connection, MailSettings, MessageStatus } from "./types";
import { senderConnectionDetails, usesBrevoRewrite } from "./sender";
import { renderEmailHtml } from "./email-template";

const API = "https://api.brevo.com/v3";
type Fetcher = typeof fetch;
type Json = Record<string, unknown>;
function object(value: unknown): Json { return value && typeof value === "object" && !Array.isArray(value) ? value as Json : {}; }

async function read(apiKey: string, path: string, fetcher: Fetcher): Promise<Json> {
  let response: Response;
  // Workers supports manual redirects, not "error". Reject 3xx below rather
  // than following a redirect and forwarding the API key to another host.
  try { response = await fetcher(`${API}${path}`, { headers: { "api-key": apiKey, accept: "application/json" }, signal: AbortSignal.timeout(15000), redirect: "manual", cache: "no-store" }); }
  catch { throw new Error("The mail server could not reach Brevo. Try the read-only connection check again."); }
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "Brevo rejected the API key or its permissions. Update the server secret." : `Brevo verification is unavailable (HTTP ${response.status}).`);
  try { return object(await response.json()); } catch { throw new Error("Brevo returned an unreadable verification response."); }
}

export async function checkBrevo(apiKey: string | undefined, settings: MailSettings, fetcher: Fetcher = fetch): Promise<Connection> {
  const senderDetails = senderConnectionDetails(settings.senderEmail);
  if (!apiKey) return { configured: false, checkedAt: null, senderVerified: false, domainAuthenticated: false, ...senderDetails, error: "Add BREVO_API_KEY as a server secret, then verify your sender in Brevo." };
  const result: Connection = { configured: true, checkedAt: new Date().toISOString(), senderVerified: false, domainAuthenticated: false, ...senderDetails, error: null };
  const domain = settings.senderEmail.split("@")[1];
  try {
    const [senders, configuration] = await Promise.all([
      read(apiKey, `/senders?domain=${encodeURIComponent(domain)}`, fetcher),
      result.senderMode === "authenticated_domain" ? read(apiKey, `/senders/domains/${encodeURIComponent(domain)}`, fetcher) : Promise.resolve(null),
    ]);
    result.senderVerified = Array.isArray(senders.senders) && senders.senders.some((item) => { const sender = object(item); return sender.active === true && typeof sender.email === "string" && sender.email.toLowerCase() === settings.senderEmail; });
    result.domainAuthenticated = configuration?.authenticated === true && configuration.verified === true && typeof configuration.domain === "string" && configuration.domain.toLowerCase() === domain;
    if (!result.senderVerified) result.error = "Add and verify this exact requested sender address in Brevo before sending.";
    else if (result.senderMode === "authenticated_domain" && !result.domainAuthenticated) result.error = "Authenticate and verify the From domain in Brevo before sending. An active sender alone is insufficient.";
  } catch (error) { result.error = error instanceof Error ? error.message : "Brevo verification failed."; }
  return result;
}

export type ProviderOutcome = { status: "accepted" | "failed" | "unknown"; providerMessageId: string | null; lastEvent: string };
export async function sendBrevo(apiKey: string, settings: MailSettings, recipient: { email: string; name: string }, subject: string, body: string, key: string, attachment?: { name: string; content: string }, fetcher: Fetcher = fetch): Promise<ProviderOutcome> {
  const senderNote = usesBrevoRewrite(settings.senderEmail) ? ` Requested sender: ${settings.senderEmail}; Brevo may replace the actual From address with one on its managed domain. Reply-to: ${settings.replyTo}.` : "";
  const outcome = (status: ProviderOutcome["status"], providerMessageId: string | null, lastEvent: string): ProviderOutcome => ({ status, providerMessageId, lastEvent: lastEvent + senderNote });
  try {
    const response = await fetcher(`${API}/smtp/email`, {
      method: "POST", headers: { "api-key": apiKey, accept: "application/json", "content-type": "application/json" },
      body: JSON.stringify({ sender: { name: settings.senderName, email: settings.senderEmail }, to: [{ email: recipient.email, name: recipient.name }], replyTo: { email: settings.replyTo, name: settings.senderName }, subject, htmlContent: renderEmailHtml(settings, subject, body), headers: { IdempotencyKey: key }, ...(attachment ? { attachment: [attachment] } : {}) }),
      signal: AbortSignal.timeout(20000), redirect: "manual",
    });
    if (response.status === 201) {
      let data: Json = {};
      try { data = object(await response.json()); } catch { /* Acceptance cannot be established without the id. */ }
      if (typeof data.messageId === "string" && data.messageId.length > 0 && data.messageId.length < 500) return outcome("accepted", data.messageId, "Brevo accepted this message. Delivery and inbox placement are not yet known.");
      return outcome("unknown", null, "Brevo returned acceptance without a usable message ID. Do not resend; check Brevo logs first.");
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408) return outcome("failed", null, `Brevo rejected this send (HTTP ${response.status}). No automatic retry will occur.`);
    return outcome("unknown", null, `The send outcome is uncertain (HTTP ${response.status}). Do not resend; check Brevo logs first.`);
  } catch {
    return outcome("unknown", null, "The connection ended before the send outcome was known. Do not resend; check Brevo logs first.");
  }
}

export type BrevoEvent = { date: string; event: string; messageId: string; email: string };
export async function getBrevoEvents(apiKey: string, messageId: string, recipient: string, fetcher: Fetcher = fetch): Promise<BrevoEvent[]> {
  const query = new URLSearchParams({ messageId, email: recipient, days: "90", limit: "5000", sort: "desc" });
  const data = await read(apiKey, `/smtp/statistics/events?${query}`, fetcher);
  if (!Array.isArray(data.events)) return [];
  return data.events.flatMap((item) => {
    const event = object(item);
    if (event.messageId !== messageId || typeof event.email !== "string" || event.email.toLowerCase() !== recipient || typeof event.event !== "string" || typeof event.date !== "string" || !Number.isFinite(Date.parse(event.date))) return [];
    return [{ date: event.date, event: event.event, messageId, email: recipient }];
  });
}

export const TERMINAL_STATUSES: MessageStatus[] = ["bounced", "blocked", "complaint", "unsubscribed"];
