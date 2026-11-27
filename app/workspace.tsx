"use client";
import { SignOutButton } from "./sign-out-button";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDownToLine, ArrowRight, Check, CheckCheck, CircleHelp, Clock3, ContactRound, ExternalLink, FilePenLine, FileText, Inbox, LayoutDashboard, LoaderCircle, Mail, Menu, MoreHorizontal, Paperclip, Plus, RefreshCw, Search, Send, Settings2, ShieldCheck, Sparkles, Trash2, UsersRound, X } from "lucide-react";
import type { Contact, ContactBasis, ContactStatus, Draft, MailSettings, Message, MessageStatus, Workspace } from "@/lib/types";
import { connectionReady, usesBrevoRewrite } from "@/lib/sender";
import { EmailDesignPreview } from "./email-design-preview";
import { getOutreachSummary, lagosDay, type ContactProgress } from "@/lib/outreach";
import { NextActions, OutreachTracker } from "./outreach-tracker";
import { ContactProfile, type ContactProgressUpdate } from "./contact-profile";

type View = "overview" | "outreach" | "compose" | "contacts" | "drafts" | "activity" | "settings";
type ContactFields = Pick<Contact, "name" | "company" | "email" | "basis" | "evidence" | "status" | "notes">;
type Attachment = { name: string; content: string; size: number };
type Review = { draftId: string | null; draftUpdatedAt: string | null; settings: MailSettings; contact: Contact | undefined; subject: string; body: string; attachment: Attachment | null; saved: boolean };
const EMPTY_CONTACT: ContactFields = { name: "", company: "", email: "", basis: "unverified", evidence: "", status: "active", notes: "" };
const NAV = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "outreach", label: "Outreach tracker", icon: ContactRound },
  { id: "contacts", label: "Contacts", icon: UsersRound },
  { id: "drafts", label: "Drafts", icon: FilePenLine },
  { id: "activity", label: "Email activity", icon: Send },
] as const;
const BASIS: Record<ContactBasis, string> = { requested: "Requested website help", conversation: "Existing conversation", opt_in: "Explicit opt-in", unverified: "Not verified yet" };
const CONTACT_STATUS: Record<ContactStatus, string> = { active: "Active", closed: "Closed", won: "Won", do_not_contact: "Do not contact" };
const STATUS: Record<MessageStatus, string> = { submitting: "Submitting", accepted: "Accepted by Brevo", delivered: "Delivered to mail server", deferred: "Deferred", bounced: "Bounced", blocked: "Blocked", complaint: "Spam complaint", unsubscribed: "Unsubscribed", unknown: "Delivery unknown", replied: "Reply received", historical_sent: "Reported sent", failed: "Failed" };
class RequestError extends Error { constructor(message: string, public status: number) { super(message); } }
async function api<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(path, { method, credentials: "same-origin", headers: method !== "GET" ? { "Content-Type": "application/json" } : undefined, body: data === undefined ? undefined : JSON.stringify(data), cache: "no-store" });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "We could not complete that request. Please try again.";
    throw new RequestError(message, response.status);
  }
  return result as T;
}
function shortDate(value: string) { return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Lagos" }).format(new Date(value)); }
function fullDate(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date(`${value}T12:00:00+01:00`));
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(value));
}
function initials(value: string) { return value.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase() || "?"; }
function StatusBadge({ status }: { status: MessageStatus }) { return <span className={`status-badge status-${status}`}><span />{STATUS[status]}</span>; }
function Empty({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) { return <div className="empty-state"><span className="empty-icon">{icon}</span><h3>{title}</h3><div className="empty-description">{children}</div>{action}</div>; }
function Modal({ title, subtitle, children, onClose, wide = false, error }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean; error?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = ref.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog className={`modal ${wide ? "modal-wide" : ""}`} ref={ref} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="modal-heading"><div><h2 id="modal-title">{title}</h2>{subtitle ? <p>{subtitle}</p> : null}</div><button type="button" className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={20} /></button></div>{error ? <div className="modal-error" role="alert"><CircleHelp size={16} />{error}</div> : null}{children}
  </dialog>;
}

export default function MailWorkspace({ accountEmail }: { accountEmail: string }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [today, setToday] = useState(() => lagosDay());
  const [view, setView] = useState<View>("overview");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [pending, setPending] = useState("");
  const [deliveryProgress, setDeliveryProgress] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [authNeeded, setAuthNeeded] = useState(false);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [contactModal, setContactModal] = useState(false);
  const [contactId, setContactId] = useState<string | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [contactFields, setContactFields] = useState<ContactFields>(EMPTY_CONTACT);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [recipient, setRecipient] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [settings, setSettings] = useState<MailSettings | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const sendKeys = useRef(new Map<string, string>());
  const reload = useCallback(async () => { const data = await api<Workspace>("/api/workspace"); setWorkspace(data); return data; }, []);
  useEffect(() => {
    let alive = true;
    api<Workspace>("/api/workspace").then(data => { if (alive) { setWorkspace(data); setSettings(data.settings); } }).catch((reason: unknown) => { if (alive) { setError(reason instanceof Error ? reason.message : "Could not load workspace."); setAuthNeeded(reason instanceof RequestError && reason.status === 401); } });
    return () => { alive = false; };
  }, []);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(""), 6000); return () => window.clearTimeout(timer); }, [notice]);
  useEffect(() => { const timer = window.setInterval(() => { const day = lagosDay(); setToday(current => current === day ? current : day); }, 60000); return () => window.clearInterval(timer); }, []);
  async function run(label: string, operation: () => Promise<void>) {
    if (pending) return;
    setPending(label); setError("");
    try { await operation(); } catch (reason) { setError(reason instanceof Error ? reason.message : "Something went wrong. Please try again."); if (reason instanceof RequestError && reason.status === 401) setAuthNeeded(true); } finally { setPending(""); }
  }
  function navigate(next: View) { setView(next); setMobileMenu(false); setQuery(""); }
  const contacts = workspace?.contacts ?? [];
  const drafts = workspace?.drafts ?? [];
  const messages = workspace?.messages ?? [];
  const outreach = useMemo(() => workspace ? getOutreachSummary(workspace, today) : null, [workspace, today]);
  const profileProgress = outreach?.rows.find(row => row.contact.id === profileId);
  const contactMap = new Map(contacts.map(contact => [contact.id, contact]));
  const currentContact = contactMap.get(recipient);
  const savedDraft = drafts.find(draft => draft.id === draftId);
  const dirty = !savedDraft || savedDraft.contactId !== recipient || savedDraft.subject !== subject || savedDraft.body !== body;
  const ready = !!workspace && connectionReady(workspace.connection);
  const senderRewrite = usesBrevoRewrite(workspace?.settings.senderEmail ?? "");
  const editingSenderRewrite = usesBrevoRewrite(settings?.senderEmail ?? "");
  const contactAllowed = !!currentContact && currentContact.status === "active" && currentContact.basis !== "unverified" && !!currentContact.evidence.trim();
  const complete = !!recipient && !!subject.trim() && !!body.trim();
  const canSend = ready && contactAllowed && complete && !!draftId && !dirty && !pending;
  const reviewAllowed = !!review?.contact && review.contact.status === "active" && review.contact.basis !== "unverified" && !!review.contact.evidence.trim();
  const canSendReview = !!review?.saved && !!review.draftId && !!review.draftUpdatedAt && reviewAllowed && ready && !pending;
  const submittedCount = messages.filter(message => message.providerMessageId).length;
  const deliveredCount = messages.filter(message => message.status === "delivered").length;
  const activeCount = contacts.filter(contact => contact.status === "active").length;
  const filteredContacts = contacts.filter(contact => `${contact.name} ${contact.company} ${contact.email}`.toLowerCase().includes(query.toLowerCase()));
  const filteredDrafts = drafts.filter(draft => `${draft.subject} ${contactMap.get(draft.contactId)?.name ?? ""}`.toLowerCase().includes(query.toLowerCase()));
  const filteredMessages = messages.filter(message => `${message.subject} ${contactMap.get(message.contactId)?.name ?? ""} ${STATUS[message.status]}`.toLowerCase().includes(query.toLowerCase()));
  function compose(contact?: Contact) {
    if (dirty && (subject.trim() || body.trim()) && !window.confirm("Start a new email? Your unsaved changes will be discarded.")) return;
    setProfileId(null); setDraftId(null); setRecipient(contact?.id ?? ""); setSubject(""); setBody(""); setAttachment(null); setConfirmed(false); setError(""); navigate("compose");
  }
  function editDraft(draft: Draft) { setProfileId(null); setDraftId(draft.id); setRecipient(draft.contactId); setSubject(draft.subject); setBody(draft.body); setAttachment(null); setConfirmed(false); navigate("compose"); }
  function openContact(contact?: Contact) { setProfileId(null); setError(""); setContactId(contact?.id ?? null); setContactFields(contact ? { name: contact.name, company: contact.company, email: contact.email, basis: contact.basis, evidence: contact.evidence, status: contact.status, notes: contact.notes } : { ...EMPTY_CONTACT }); setContactModal(true); }
  function openProfile(contact: Contact) { setError(""); setProfileId(contact.id); }
  async function updateProgress(contact: Contact, update: ContactProgressUpdate) {
    await run(`progress-${contact.id}`, async () => { await api<Contact>(`/api/contacts/${contact.id}`, "PATCH", update); await reload(); setNotice("Contact progress updated. Nothing has been sent."); });
  }
  function startOutreach(row: ContactProgress) {
    if (row.action === "check_delivery") {
      const uncertain = row.attentionMessage ?? row.latestMessage;
      setProfileId(null); navigate("activity"); if (uncertain) setSelectedMessage(uncertain); return;
    }
    if (row.action === "verify_contact") { openContact(row.contact); return; }
    if (row.action === "review_draft" && row.drafts[0]) { editDraft(row.drafts[0]); return; }
    if (["none", "wait", "respond"].includes(row.action)) { openProfile(row.contact); return; }
    if (dirty && (subject.trim() || body.trim()) && !window.confirm("Prepare this email? Your unsaved changes will be discarded.")) return;
    const latest = row.messages.find(message => message.recipientEmail === row.contact.email && (message.providerMessageId || ["historical_sent", "replied"].includes(message.status)));
    const followUp = row.action === "draft_follow_up";
    const firstName = row.contact.name.trim().split(/\s+/)[0] || row.contact.name;
    setProfileId(null); setDraftId(null); setRecipient(row.contact.id); setAttachment(null); setConfirmed(false); setError("");
    setSubject(followUp && latest ? /^re:/i.test(latest.subject) ? latest.subject : `Re: ${latest.subject}` : "");
    setBody(followUp ? `Hi ${firstName},\n\nI wanted to follow up on my last email. Is this still something you would like to explore? Happy to answer any questions when the time is right.\n\nBest,\n${workspace?.settings.senderName ?? ""}` : "");
    navigate("compose"); setNotice(followUp ? "Follow-up prepared for you to edit. Save and review it before sending." : "Write your first email, then save and review it before sending.");
  }
  function previewEmail() { if (!workspace) return; setError(""); setConfirmed(false); setReview({ draftId, draftUpdatedAt: savedDraft?.updatedAt ?? null, settings: { ...workspace.settings }, contact: currentContact ? { ...currentContact } : undefined, subject, body, attachment: attachment ? { ...attachment } : null, saved: !!savedDraft && !dirty }); }
  async function saveDraft() { await run("draft", async () => { const draft = await api<Draft>("/api/drafts", "POST", { id: draftId ?? undefined, contactId: recipient, subject, body }); setDraftId(draft.id); await reload(); setNotice("Draft saved. You can come back to it anytime."); }); }
  async function saveContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); await run("contact", async () => { const contact = await api<Contact>(contactId ? `/api/contacts/${contactId}` : "/api/contacts", contactId ? "PATCH" : "POST", contactFields); await reload(); setContactModal(false); if (view === "compose") setRecipient(contact.id); setNotice(contactId ? "Contact updated." : "Contact added to your workspace."); });
  }
  async function addAttachment(file?: File) {
    if (!file) return;
    if ((file.type && file.type !== "application/pdf") || !file.name.toLowerCase().endsWith(".pdf")) { setError("Please choose a PDF file for your CV."); return; }
    if (file.size > 2 * 1024 * 1024) { setError("Your PDF must be 2 MB or smaller."); return; }
    try { const content = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1]); reader.onerror = () => reject(new Error("The PDF could not be read.")); reader.readAsDataURL(file); }); setAttachment({ name: file.name, content, size: file.size }); setNotice("PDF attached for this session. It is not saved with the draft."); } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not attach PDF."); }
  }
  async function sendEmail() {
    if (!canSendReview || !confirmed || !review) return;
    await run("send", async () => {
      const version = `${review.draftId}:${review.draftUpdatedAt}:${review.attachment?.name ?? ""}:${review.attachment?.size ?? 0}`;
      let key = sendKeys.current.get(version); if (!key) { key = crypto.randomUUID(); sendKeys.current.set(version, key); }
      const message = await api<Message>("/api/send", "POST", { draftId: review.draftId, idempotencyKey: key, confirmed: true, reviewedDraftUpdatedAt: review.draftUpdatedAt, reviewedRecipientEmail: review.contact?.email, reviewedSettings: review.settings, attachment: review.attachment ? { name: review.attachment.name, content: review.attachment.content } : undefined });
      await reload(); setReview(null); setConfirmed(false);
      if (message.status === "accepted" || message.status === "delivered") { setDraftId(null); setRecipient(""); setSubject(""); setBody(""); setAttachment(null); navigate("activity"); setNotice("Brevo accepted your email. This does not confirm inbox placement."); }
      else { setSelectedMessage(message); setError(message.lastEvent || "Submission has not been confirmed. Check activity before trying again."); navigate("activity"); }
    });
  }
  async function refreshMessage(message: Message) { await run(`refresh-${message.id}`, async () => { const updated = await api<Message>(`/api/messages/${message.id}/refresh`, "POST", {}); await reload(); if (selectedMessage?.id === message.id) setSelectedMessage(updated); setNotice("Provider status checked. A delivered status does not confirm inbox placement."); }); }
  async function refreshRecentDelivery() {
    await run("recent-delivery", async () => {
      const recent = messages.filter(message => message.providerMessageId).sort((a, b) => Date.parse(b.sentAt) - Date.parse(a.sentAt)).slice(0, 20);
      let checked = 0, failed = 0;
      setDeliveryProgress(`Checking 0 of ${recent.length} recent provider records, including previously delivered emails.`);
      for (let index = 0; index < recent.length; index++) {
        try { await api<Message>(`/api/messages/${recent[index].id}/refresh`, "POST", {}); checked++; }
        catch { failed++; }
        setDeliveryProgress(`Checked ${index + 1} of ${recent.length} recent provider records. ${failed ? `${failed} check${failed === 1 ? "" : "s"} unavailable; previous statuses kept.` : ""}`);
      }
      await reload();
      const result = `${checked} delivery check${checked === 1 ? "" : "s"} completed${failed ? `; ${failed} unavailable, with previous statuses kept` : ""}. Mail-server delivery does not confirm inbox placement.`;
      setDeliveryProgress(result); setNotice(result);
    });
  }
  function exportWorkspace() { if (!workspace) return; const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), ...workspace }, null, 2)], { type: "application/json" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `gazi-mail-backup-${new Date().toISOString().slice(0, 10)}.json`; link.click(); URL.revokeObjectURL(url); setNotice("Workspace backup downloaded. Keep it somewhere private."); }
  const title = { overview: "Overview", outreach: "Outreach tracker", compose: "Compose email", contacts: "Contacts", drafts: "Drafts", activity: "Email activity", settings: "Settings" }[view];

  return <div className="app-shell">
    <a className="skip-link" href="#main-content">Skip to content</a>
    {mobileMenu ? <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMobileMenu(false)} /> : null}
    <aside id="workspace-navigation" className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`} aria-label="Workspace navigation">
      <button className="brand" onClick={() => navigate("overview")} aria-label="Gazi Mail overview"><span className="brand-mark"><Mail size={23} strokeWidth={1.65} /></span><span>GAZI<span className="brand-sub">MAIL</span></span><span className="brand-dot" /></button>
      <div className="workspace-switch"><span className="workspace-avatar">G</span><div><strong>Gazi Dev</strong><span>Personal workspace</span></div><ShieldCheck size={16} /></div>
      <button className="compose-nav" onClick={() => compose()}><Plus size={19} />Write an email</button>
      <p className="nav-caption">YOUR WORKSPACE</p><nav>{NAV.map(item => <button key={item.id} className={`nav-item ${view === item.id ? "nav-active" : ""}`} aria-current={view === item.id ? "page" : undefined} onClick={() => navigate(item.id)}><item.icon size={19} strokeWidth={1.65} /><span>{item.label}</span>{item.id === "drafts" && drafts.length > 0 ? <span className="nav-count">{drafts.length}</span> : null}</button>)}</nav>
      <div className="sidebar-bottom"><div className="private-note"><ShieldCheck size={18} /><div><strong>A little more intentional.</strong><p>One thoughtful email.<br />One real conversation.</p></div></div><button className={`nav-item ${view === "settings" ? "nav-active" : ""}`} onClick={() => navigate("settings")} aria-current={view === "settings" ? "page" : undefined}><Settings2 size={19} /><span>Settings & connection</span></button><div className="profile"><span className="profile-avatar">A</span><div><strong>Abdullah</strong><span>Gazi Dev</span></div><span className="online-dot" title="Private workspace" /></div></div>
    </aside>
    <div className="workspace-main"><header className="topbar"><div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Open navigation" aria-controls="workspace-navigation" aria-expanded={mobileMenu} onClick={() => setMobileMenu(true)}><Menu size={22} /></button><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{title}</strong></div><div className="topbar-actions"><button className="search-trigger" onClick={() => setSearchOpen(true)}><Search size={17} /><span>Search workspace</span></button><span className="private-label"><span />Private</span><button className="top-avatar" onClick={() => navigate("settings")} aria-label="Open account settings">A</button></div></header>
      <main id="main-content" className={`main-content view-${view}`}>
        {notice ? <div className="toast" role="status"><CheckCheck size={18} /><span>{notice}</span><button onClick={() => setNotice("")} className="icon-button" aria-label="Dismiss notification"><X size={16} /></button></div> : null}
        {error ? <div className="error-banner" role="alert"><CircleHelp size={18} /><div>{error}{authNeeded ? <a href="/login" target="_top">Sign in to your private workspace <ArrowRight size={14} /></a> : null}</div><button className="icon-button" aria-label="Dismiss error" onClick={() => setError("")}><X size={17} /></button></div> : null}
        {!workspace ? <div className="loading-state"><span className="loading-mark"><Mail size={26} /></span><h1>{authNeeded ? "Your workspace is private" : error ? "Let’s try that again" : "Opening your workspace"}</h1><p>{authNeeded ? "Sign in with your email and password to access your emails and contacts." : error ? "Your data hasn’t loaded yet. Reload to reconnect." : "Getting your contacts, drafts and activity ready."}</p>{!error ? <LoaderCircle className="spin" size={21} /> : <button className="button button-secondary" onClick={() => { void run("reload", async () => { const next = await reload(); setSettings(next.settings); }); }}>Try again <RefreshCw size={15} /></button>}</div> : <>
        {view === "overview" ? <>
          <div className="page-heading"><div><p className="eyebrow">YOUR OUTREACH, IN ONE PLACE</p><h1>Good to see you, Abdullah<span className="heading-dot">.</span></h1><p>Make room for your next good conversation.</p></div><div className="date-label"><span className="date-dot" />{new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Lagos" }).format(new Date())}</div></div>
          {!ready ? <div className="connection-banner"><span className="banner-icon"><Mail size={22} strokeWidth={1.7} /></span><div><div className="banner-label">A QUICK FIRST STEP <span>SETUP REQUIRED</span></div><h2>Connect your sender. Start a conversation.</h2><p>{senderRewrite ? `Set up Brevo and verify ${workspace.settings.senderEmail} with the email code. Brevo will replace the outgoing From address with a managed address; you do not need your own domain.` : "Your drafts are ready when you are. Set up Brevo and authenticate your sending domain to send from here."}</p></div><button className="button button-dark" onClick={() => navigate("settings")}>Set up email <ArrowRight size={16} /></button></div> : <div className="connected-banner"><ShieldCheck size={20} /><div><strong>{senderRewrite ? "Your verified sender is connected" : "Your authenticated sender is connected"}</strong><span>{workspace.settings.senderEmail} · {senderRewrite ? "Brevo replaces the outgoing From address." : "Send each email after review."}</span></div><button className="text-button" onClick={() => navigate("settings")}>Manage <ArrowRight size={15} /></button></div>}
          <div className="stats-grid"><Stat icon={<UsersRound size={20} />} label="Active contacts" value={activeCount} detail="People to have a conversation with" /><Stat icon={<FilePenLine size={20} />} label="Drafts in progress" value={drafts.length} detail="A little thought before you send" /><Stat icon={<Send size={19} />} label="Submitted through Brevo" value={submittedCount} detail="Provider IDs recorded in this workspace" /><Stat icon={<CheckCheck size={20} />} label="Delivered to mail server" value={deliveredCount} detail="Inbox placement is not confirmed" /></div>
          {outreach ? <NextActions summary={outreach} busy={!!pending} onProfile={row => openProfile(row.contact)} onAction={startOutreach} onViewAll={() => navigate("outreach")} /> : null}
          <div className="overview-grid"><section className="panel activity-panel"><div className="panel-heading"><div><h2>Recent activity</h2><p>A clear record of what happened.</p></div><button className="text-button" onClick={() => navigate("activity")}>View all <ArrowRight size={15} /></button></div>{messages.length ? <div className="recent-list">{messages.slice(0, 4).map(message => <button className="recent-row" key={message.id} onClick={() => setSelectedMessage(message)}><span className="contact-avatar">{initials(contactMap.get(message.contactId)?.name || "Contact")}</span><div><strong>{contactMap.get(message.contactId)?.name || "Contact"}</strong><span>{message.subject}</span></div><div className="recent-meta"><StatusBadge status={message.status} /><span>{shortDate(message.sentAt)}</span></div></button>)}</div> : <Empty icon={<Inbox size={27} strokeWidth={1.4} />} title="A fresh start for your outreach">Your emails will appear here with their real delivery status.<button className="text-button empty-link" onClick={() => compose()}>Write your first email <ArrowRight size={15} /></button></Empty>}<div className="panel-foot"><span className="tiny-dot" />Provider events. No guessed inbox placement.</div></section>
          <section className="thoughtful-card"><span className="small-label"><Sparkles size={15} />A THOUGHTFUL APPROACH</span><div className="envelope-art" aria-hidden="true"><div className="art-note"><span /><span /><span /><i><Check size={15} /></i></div><div className="art-envelope"><Mail size={58} strokeWidth={0.8} /></div><span className="art-spark spark-one">✦</span><span className="art-spark spark-two">✧</span></div><h2>Good work starts<br />with a real connection.</h2><p>Keep it personal. Show relevant work, ask one clear question, and give people room to reply.</p><button className="button button-outline" onClick={() => compose()}>Start writing <ArrowRight size={16} /></button></section></div>
          <div className="section-heading"><h2>Your next steps</h2><span>Small steps. Better conversations.</span></div><div className="next-steps"><button onClick={() => openContact()}><span className="step-icon"><ContactRound size={21} strokeWidth={1.5} /></span><span><strong>Add a contact</strong><small>Save who they are and why you’re reaching out.</small></span><ArrowRight size={17} /></button><button onClick={() => navigate("drafts")}><span className="step-icon"><FileText size={21} strokeWidth={1.5} /></span><span><strong>Make a draft your own</strong><small>Relevant work. A simple, clear next step.</small></span><ArrowRight size={17} /></button><button disabled={!!pending} onClick={() => { void run("history", async () => { await api<Workspace>("/api/import-history", "POST", {}); await reload(); setNotice("Existing Example Agency and closed Example Studio records added. These are user-reported history, not provider delivery data."); }); }}><span className="step-icon"><Clock3 size={21} strokeWidth={1.5} /></span><span><strong>{pending === "history" ? "Adding records…" : "Add existing outreach records"}</strong><small>Bring in your known Example Agency and Example Studio history.</small></span><Plus size={17} /></button></div>
          <div className="quiet-footer"><span><ShieldCheck size={14} />Your private workspace. Your pace.</span><span>Made for meaningful work.</span></div>
        </> : null}
        {view === "outreach" && outreach ? <OutreachTracker summary={outreach} busy={!!pending} onProfile={row => openProfile(row.contact)} onAction={startOutreach} onAddContact={() => openContact()} onRefreshDelivery={() => { void refreshRecentDelivery(); }} refreshing={pending === "recent-delivery"} refreshProgress={deliveryProgress} /> : null}
        {view === "compose" ? <>
          <div className="page-heading"><div><p className="eyebrow">ONE PERSON. ONE GOOD EMAIL.</p><h1>{draftId ? "A little closer to send." : "Start a conversation."}</h1><p>Be specific, be helpful, and make it easy to reply.</p></div><button className="button button-secondary" disabled={!complete} onClick={previewEmail}>Preview <ExternalLink size={15} /></button></div>
          <div className="compose-layout"><section className="panel composer"><div className="composer-top"><span><span className={`tiny-dot ${dirty ? "dot-orange" : "dot-green"}`} />{dirty ? "Unsaved draft" : "Draft saved"}</span><span>Gazi Dev email design</span></div><form onSubmit={event => { event.preventDefault(); void saveDraft(); }}>
            <div className="compose-field recipient-field"><label htmlFor="recipient">To</label><select id="recipient" value={recipient} onChange={event => setRecipient(event.target.value)} required><option value="">Choose a contact</option>{contacts.map(contact => <option value={contact.id} key={contact.id} disabled={contact.status !== "active"}>{contact.name} — {contact.email}{contact.status !== "active" ? ` (${CONTACT_STATUS[contact.status]})` : ""}</option>)}</select><button type="button" className="icon-button" aria-label="Add a contact" onClick={() => openContact()}><Plus size={18} /></button></div>
            <div className="compose-field"><span className="field-prefix">From</span><div className="sender-line"><strong>{workspace.settings.senderName}</strong><span>&lt;{workspace.settings.senderEmail}&gt;</span></div></div>
            <div className="compose-field"><label htmlFor="subject">Subject</label><input id="subject" value={subject} onChange={event => setSubject(event.target.value)} placeholder="A clear reason to open your email" maxLength={180} required /></div>
            <label htmlFor="message-body" className="sr-only">Email message</label><textarea className="message-body" id="message-body" value={body} onChange={event => setBody(event.target.value)} placeholder={currentContact ? `Hi ${currentContact.name.split(" ")[0]},\n\nWhat would you like to say?` : "Hi there,\n\nA thoughtful email starts here…"} required maxLength={20000} />
            {attachment ? <div className="attachment-chip"><FileText size={18} /><span><strong>{attachment.name}</strong><small>{Math.ceil(attachment.size / 1024)} KB · Attached for this session</small></span><button className="icon-button" type="button" aria-label="Remove attachment" onClick={() => { setAttachment(null); if (fileInput.current) fileInput.current.value = ""; }}><X size={16} /></button></div> : null}
            <div className="composer-tools"><div><input ref={fileInput} className="sr-only" type="file" id="cv-file" accept="application/pdf,.pdf" onChange={event => { void addAttachment(event.target.files?.[0]); }} /><button type="button" className="text-button" onClick={() => fileInput.current?.click()}><Paperclip size={17} />Attach CV</button><span>PDF · up to 2 MB</span></div><span>{body.length.toLocaleString()} characters</span></div>
            <div className="composer-bottom"><button type="submit" className="button button-secondary" disabled={!complete || !!pending}>{pending === "draft" ? <LoaderCircle size={16} className="spin" /> : <FilePenLine size={16} />}Save draft</button><button type="button" className="button button-primary" disabled={!canSend} onClick={previewEmail}>Review & send <ArrowRight size={16} /></button></div>
          </form></section><aside className="compose-aside"><div className="panel guidance"><span className="small-label"><Sparkles size={15} />KEEP IT HUMAN</span><h3>A good email has<br />a simple purpose.</h3><ol><li><span>01</span>Show that you understand their request.</li><li><span>02</span>Share one or two relevant examples.</li><li><span>03</span>Ask one clear question.</li></ol></div><div className="send-checklist"><h3><ShieldCheck size={17} />Before you send</h3><CheckItem done={ready}>{senderRewrite ? "Verified Brevo sender connected" : "Authenticated sender connected"}</CheckItem><CheckItem done={contactAllowed}>Contact permission documented</CheckItem><CheckItem done={!!draftId && !dirty}>Latest version saved as a draft</CheckItem><p>{!ready ? <button className="text-button" onClick={() => navigate("settings")}>Finish email setup <ArrowRight size={14} /></button> : "You’ll review and confirm every send."}</p></div>{currentContact ? <div className="contact-context"><span className="small-label">YOUR CONTACT</span><strong>{currentContact.name}</strong><span>{currentContact.company || currentContact.email}</span><p>{BASIS[currentContact.basis]}</p>{currentContact.evidence ? <blockquote>{currentContact.evidence}</blockquote> : null}<button className="text-button" onClick={() => openContact(currentContact)}>Edit contact details <ArrowRight size={14} /></button></div> : null}</aside></div>
          <p className="below-note"><ShieldCheck size={14} />{senderRewrite ? `Brevo replaces the outgoing From address with a managed address. Replies go to ${workspace.settings.replyTo}. Inbox placement is never guaranteed.` : "Gazi Mail uses your authenticated domain through Brevo. Replies go to your reply-to inbox. Inbox placement is never guaranteed."}</p>
        </> : null}
        {view === "contacts" ? <><div className="page-heading"><div><p className="eyebrow">PEOPLE, BEFORE PROSPECTS</p><h1>Your contacts<span className="heading-dot">.</span></h1><p>Keep the context that makes each conversation matter.</p></div><button className="button button-primary" onClick={() => openContact()}><Plus size={17} />Add contact</button></div><section className="panel"><ListToolbar count={contacts.length} noun="contact" query={query} onQuery={setQuery} placeholder="Search contacts…" />{filteredContacts.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Contact</th><th>Email address</th><th>Contact basis</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{filteredContacts.map(contact => <tr key={contact.id}><td><button className="contact-cell" onClick={() => openProfile(contact)}><span className="contact-avatar">{initials(contact.name)}</span><span><strong>{contact.name}</strong><small>{contact.company || "Independent contact"}</small></span></button></td><td><span className="email-text">{contact.email}</span></td><td><span className={`basis-tag ${contact.basis === "unverified" ? "basis-unverified" : ""}`}>{BASIS[contact.basis]}</span></td><td><span className={`contact-status contact-${contact.status}`}><span />{CONTACT_STATUS[contact.status]}</span></td><td><div className="row-actions"><button className="icon-button" title="Compose email" aria-label={`Write to ${contact.name}`} disabled={contact.status !== "active"} onClick={() => compose(contact)}><Mail size={17} /></button><button className="text-button" onClick={() => openProfile(contact)}>View stats</button><button className="icon-button" title="Edit contact" aria-label={`Edit ${contact.name}`} onClick={() => openContact(contact)}><MoreHorizontal size={19} /></button></div></td></tr>)}</tbody></table></div> : <Empty icon={<UsersRound size={28} strokeWidth={1.4} />} title={query ? "No contacts found" : "Your next conversation starts here"}>{query ? "Try another name, company or email address." : "Add a contact and note their request, existing conversation, or permission to hear from you."}{!query ? <button className="button button-secondary" onClick={() => openContact()}><Plus size={16} />Add your first contact</button> : null}</Empty>}</section><p className="below-note"><ShieldCheck size={14} />Unverified, closed and do-not-contact records cannot receive emails from this workspace.</p></> : null}
        {view === "drafts" ? <><div className="page-heading"><div><p className="eyebrow">A LITTLE THOUGHT GOES A LONG WAY</p><h1>Ready when you are<span className="heading-dot">.</span></h1><p>Your saved emails, with room to make them your own.</p></div><button className="button button-primary" onClick={() => compose()}><Plus size={17} />New email</button></div><section className="panel"><ListToolbar count={drafts.length} noun="draft" query={query} onQuery={setQuery} placeholder="Search drafts…" />{filteredDrafts.length ? <div className="draft-list">{filteredDrafts.map(draft => <article className="draft-row" key={draft.id}><button className="draft-content" onClick={() => editDraft(draft)}><span className="draft-icon"><FilePenLine size={22} strokeWidth={1.5} /></span><div><span className="draft-recipient">To {contactMap.get(draft.contactId)?.name || "Contact"}</span><h3>{draft.subject}</h3><p>{draft.body}</p><span className="draft-updated">Edited {fullDate(draft.updatedAt)} · Lagos time</span></div></button><button className="icon-button" aria-label={`Delete draft: ${draft.subject}`} disabled={!!pending} onClick={() => { if (window.confirm("Delete this saved draft? This cannot be undone.")) void run(`delete-${draft.id}`, async () => { await api(`/api/drafts/${draft.id}`, "DELETE"); await reload(); if (draftId === draft.id) setDraftId(null); setNotice("Draft deleted."); }); }}><Trash2 size={17} /></button><button className="button button-secondary button-small" onClick={() => editDraft(draft)}>Continue <ArrowRight size={14} /></button></article>)}</div> : <Empty icon={<FilePenLine size={29} strokeWidth={1.4} />} title={query ? "No matching drafts" : "Give your next email some thought"}>{query ? "Try a different subject or contact name." : "Drafts are saved privately, even before you connect Brevo. Nothing sends until you review and confirm."}{!query ? <button className="button button-secondary" onClick={() => compose()}>Write an email <ArrowRight size={15} /></button> : null}</Empty>}</section></> : null}
        {view === "activity" ? <><div className="page-heading"><div><p className="eyebrow">THE REAL PICTURE</p><h1>Every email, accounted for<span className="heading-dot">.</span></h1><p>See actual provider events and your recorded conversations.</p></div><button className="button button-secondary" disabled={!!pending} onClick={() => { void run("reload", async () => { await reload(); setNotice("Workspace refreshed. Check individual emails for updated provider events."); }); }}><RefreshCw size={16} className={pending === "reload" ? "spin" : ""} />Refresh list</button></div><div className="info-strip"><CircleHelp size={18} /><p><strong>Delivered doesn’t mean inbox.</strong> Brevo can confirm recipient-server acceptance. It cannot confirm inbox placement. Opens are not treated as proof of reading.</p></div><section className="panel"><ListToolbar count={messages.length} noun="email record" query={query} onQuery={setQuery} placeholder="Search emails or status…" />{filteredMessages.length ? <div className="activity-list">{filteredMessages.map(message => <article className="activity-row" key={message.id}><span className="contact-avatar">{initials(contactMap.get(message.contactId)?.name || "Contact")}</span><button className="activity-content" onClick={() => setSelectedMessage(message)}><strong>{message.subject}</strong><span>To {contactMap.get(message.contactId)?.name || "Contact"} · {message.recipientEmail}</span><small>{fullDate(message.sentAt)} · Lagos time</small></button><div className="activity-status"><StatusBadge status={message.status} /><span>{message.providerMessageId ? "Brevo provider record" : message.status === "historical_sent" || message.status === "replied" ? "User-reported history" : "Brevo submission record"}</span></div><button className="icon-button" disabled={!message.providerMessageId || !!pending} title={message.providerMessageId ? "Check provider status" : "Manually sent email has no Brevo delivery data"} aria-label={`Check status for ${message.subject}`} onClick={() => { void refreshMessage(message); }}><RefreshCw size={17} className={pending === `refresh-${message.id}` ? "spin" : ""} /></button></article>)}</div> : <Empty icon={<Send size={28} strokeWidth={1.4} />} title={query ? "No matching emails" : "Your activity starts with a conversation"}>{query ? "Search for a different subject, contact or status." : "Sent emails and imported history will appear here. A manual record is always labelled separately from provider events."}</Empty>}</section></> : null}
        {view === "settings" ? <>
          <div className="page-heading"><div><p className="eyebrow">MAKE YOURSELF AT HOME</p><h1>A proper introduction<span className="heading-dot">.</span></h1><p>Your sender details, connection and private workspace.</p></div><span className={`connection-pill ${ready ? "is-connected" : ""}`}><span />{ready ? "Sender connected" : "Setup required"}</span></div>
          <div className="settings-grid">
            <section className="panel settings-panel">
              <div className="panel-heading"><div><h2>Sender identity</h2><p>Your name, requested sender and reply address.</p></div><Mail size={21} /></div>
              <form className="settings-form" onSubmit={event => { event.preventDefault(); if (settings) void run("settings", async () => { await api("/api/settings", "PUT", settings); await reload(); setNotice("Sender settings saved. Check the connection before sending."); }); }}>
                <label>Display name<input value={settings?.senderName ?? ""} onChange={event => setSettings(current => current ? { ...current, senderName: event.target.value } : current)} required maxLength={100} autoComplete="name" /></label>
                <label>Sending email<input value={settings?.senderEmail ?? ""} onChange={event => setSettings(current => current ? { ...current, senderEmail: event.target.value } : current)} type="email" required autoComplete="email" /><span>{editingSenderRewrite ? "Add and verify this email in Brevo. Brevo replaces the actual outgoing From address with a managed sender address." : "Verify this address and authenticate its domain in Brevo."}</span></label>
                <label>Reply-to email<input value={settings?.replyTo ?? ""} onChange={event => setSettings(current => current ? { ...current, replyTo: event.target.value } : current)} type="email" required /><span>Replies go directly to this inbox. Your Gmail address works here.</span></label>
                <div className="form-action"><button type="submit" disabled={!!pending} className="button button-primary">{pending === "settings" ? <LoaderCircle size={16} className="spin" /> : <Check size={16} />}Save sender details</button></div>
              </form>
            </section>
            <section className="panel settings-panel connection-settings">
              <div className="panel-heading"><div><h2>Brevo connection</h2><p>Your sending service, kept behind the scenes.</p></div><ShieldCheck size={21} /></div>
              <div className="connection-checks">
                <CheckItem done={workspace.connection.configured}>Server API key configured</CheckItem>
                <CheckItem done={workspace.connection.senderVerified}>Sending address verified</CheckItem>
                <CheckItem done={senderRewrite ? ready : workspace.connection.domainAuthenticated}>{senderRewrite ? "Brevo-managed sender address" : "Sending domain authenticated"}</CheckItem>
              </div>
              {workspace.connection.error ? <p className="connection-error">{workspace.connection.error}</p> : null}
              {workspace.connection.warning ? <p className="form-hint"><CircleHelp size={16} />{workspace.connection.warning}</p> : null}
              <div className="setup-steps"><span className="small-label">GET CONNECTED</span><ol>
                <li>Add <code>BREVO_API_KEY</code> as a secret in this site’s environment settings. Never paste it into an email or contact form.</li>
                <li>{senderRewrite ? `Add ${workspace.settings.senderEmail} as a sender in Brevo and verify it using the code sent to that inbox. No domain of your own is required for this mode.` : "Verify your sending address and authenticate its domain in Brevo."}</li>
                <li>Save your sender details, then check your connection below.</li>
              </ol><a href="https://app.brevo.com/senders" target="_blank" rel="noreferrer">Open Brevo sender settings <ExternalLink size={13} /></a></div>
              <button className="button button-secondary" disabled={!!pending} onClick={() => { void run("connection", async () => {
                if (settings && JSON.stringify(settings) !== JSON.stringify(workspace.settings)) { setError("Save your sender details before checking the connection."); return; }
                await api("/api/connection/check", "POST", {});
                const next = await reload();
                setNotice(connectionReady(next.connection) ? usesBrevoRewrite(next.settings.senderEmail) ? "Your verified sender is connected. Brevo will replace the outgoing From address." : "Your authenticated sender is connected." : "Connection checked. Complete any remaining setup steps.");
              }); }}><RefreshCw size={16} className={pending === "connection" ? "spin" : ""} />{pending === "connection" ? "Checking connection…" : "Check connection"}</button>
              <p className="checked-at">{workspace.connection.checkedAt ? `Last checked ${fullDate(workspace.connection.checkedAt)} · Lagos` : "Connection not checked yet"}</p>
            </section>
          </div>
          <div className="settings-note"><CircleHelp size={19} /><div><h3>Can I send from my normal Gmail address?</h3><p>Yes. Add <strong>owner@example.com</strong> as a sender in Brevo and verify the email code. Brevo replaces the actual outgoing From address with a Brevo-managed address, while replies go to your Gmail inbox. The generated address is not known before sending. To keep your exact Gmail address as the From address, use Gmail’s own sending service. Inbox placement is never guaranteed.</p></div></div>
          <section className="panel account-panel"><div><h2>Your private workspace</h2><p>Signed in as <strong>{accountEmail}</strong>. Workspace data is saved for this signed-in account.</p></div><button className="button button-secondary" onClick={exportWorkspace}><ArrowDownToLine size={16} />Export backup</button><SignOutButton /></section>
        </> : null}
        </>}
      </main>
    </div>
    {profileProgress ? <Modal error={error} wide title={profileProgress.contact.name} subtitle="The conversation, the numbers, and your next step." onClose={() => setProfileId(null)}><ContactProfile key={profileProgress.contact.id} progress={profileProgress} busy={!!pending} onSave={update => updateProgress(profileProgress.contact, update)} onEdit={() => openContact(profileProgress.contact)} onAction={() => startOutreach(profileProgress)} onCompose={() => compose(profileProgress.contact)} onDraft={editDraft} onMessage={message => { setProfileId(null); setSelectedMessage(message); }} /></Modal> : null}
    {contactModal ? <Modal error={error} title={contactId ? "A little more about your contact" : "Add a new contact"} subtitle="Keep the person and the context together." onClose={() => setContactModal(false)}><form className="contact-form" onSubmit={event => { void saveContact(event); }}><div className="form-columns"><label>Name<input required value={contactFields.name} onChange={event => setContactFields(current => ({ ...current, name: event.target.value }))} maxLength={120} placeholder="Contact name" /></label><label>Business / company<input value={contactFields.company} onChange={event => setContactFields(current => ({ ...current, company: event.target.value }))} maxLength={160} placeholder="Business name, if relevant" /></label></div><label>Email address<input required type="email" value={contactFields.email} onChange={event => setContactFields(current => ({ ...current, email: event.target.value }))} maxLength={254} placeholder="name@business.com" /></label><div className="form-columns"><label>Why can you contact them?<select value={contactFields.basis} onChange={event => setContactFields(current => ({ ...current, basis: event.target.value as ContactBasis }))}>{Object.entries(BASIS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>Status<select value={contactFields.status} onChange={event => setContactFields(current => ({ ...current, status: event.target.value as ContactStatus }))}>{Object.entries(CONTACT_STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label></div><label>Request or permission evidence<textarea value={contactFields.evidence} onChange={event => setContactFields(current => ({ ...current, evidence: event.target.value }))} required={contactFields.basis !== "unverified"} placeholder="Link to their request, the date of your conversation, or what they agreed to receive…" maxLength={2500} rows={3} /><span>Record the real source. A public email address alone does not document an invitation.</span></label><label>Private notes <span className="optional">Optional</span><textarea value={contactFields.notes} onChange={event => setContactFields(current => ({ ...current, notes: event.target.value }))} maxLength={5000} rows={2} placeholder="Useful context for your next conversation" /></label>{contactFields.basis === "unverified" ? <div className="form-hint"><CircleHelp size={16} />You can save this contact now. Verify the contact basis before sending.</div> : null}<div className="modal-actions"><button className="button button-secondary" type="button" onClick={() => setContactModal(false)}>Cancel</button><button type="submit" className="button button-primary" disabled={!!pending}>{pending === "contact" ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}{contactId ? "Save changes" : "Add contact"}</button></div></form></Modal> : null}
    {review ? <Modal error={error} wide title="One last look." subtitle="Read it as the person on the other side would." onClose={() => { if (pending !== "send") setReview(null); }}>
      <div className="email-preview">
        <dl>
          <div><dt style={usesBrevoRewrite(review.settings.senderEmail) ? { width: 95 } : undefined}>{usesBrevoRewrite(review.settings.senderEmail) ? "Requested From" : "From"}</dt><dd>{review.settings.senderName} &lt;{review.settings.senderEmail}&gt;</dd></div>
          <div><dt>To</dt><dd>{review.contact?.name} &lt;{review.contact?.email}&gt;</dd></div>
          <div><dt>Reply to</dt><dd>{review.settings.replyTo}</dd></div>
        </dl>
        {usesBrevoRewrite(review.settings.senderEmail) ? <p className="form-hint"><CircleHelp size={16} />Brevo will replace the actual outgoing From address with a Brevo-managed address. Its exact address is not known yet. Replies go to {review.settings.replyTo}. Inbox placement is not guaranteed.</p> : null}
        <EmailDesignPreview settings={review.settings} subject={review.subject} body={review.body} />{review.attachment ? <div className="preview-attachment"><Paperclip size={16} />{review.attachment.name}</div> : null}
      </div>
      <div className="send-confirmation">{!canSendReview ? <p className="form-hint"><CircleHelp size={16} />{!review.saved ? "Save this version as a draft before sending." : !reviewAllowed ? "The contact must be active with documented permission before sending." : !ready ? "Complete your Brevo sender setup before sending." : "An email action is in progress."}</p> : null}<label className="checkbox-label"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} disabled={!canSendReview} /><span>I’ve reviewed this email and the documented contact basis. Send this one email now.</span></label><p>No scheduled follow-ups or automatic sends. Delivery to the inbox is not guaranteed.</p></div>
      <div className="modal-actions"><button className="button button-secondary" disabled={pending === "send"} onClick={() => setReview(null)}>Keep editing</button><button className="button button-primary" disabled={!canSendReview || !confirmed} onClick={() => { void sendEmail(); }}>{pending === "send" ? <LoaderCircle className="spin" size={16} /> : <Send size={16} />}{pending === "send" ? "Submitting…" : "Send email"}</button></div>
    </Modal> : null}
    {selectedMessage ? <Modal error={error} wide title="Email details" subtitle="A clear record of this conversation." onClose={() => setSelectedMessage(null)}><div className="message-detail-status"><StatusBadge status={selectedMessage.status} /><span>{fullDate(selectedMessage.sentAt)} · Lagos time</span></div><div className="email-preview"><dl><div><dt>To</dt><dd>{contactMap.get(selectedMessage.contactId)?.name} &lt;{selectedMessage.recipientEmail}&gt;</dd></div></dl><h3>{selectedMessage.subject}</h3><pre>{selectedMessage.body || "Email body was not stored in this historical record."}</pre>{selectedMessage.attachmentName ? <div className="preview-attachment"><Paperclip size={16} />{selectedMessage.attachmentName}</div> : null}</div><div className="message-event"><h3>{selectedMessage.providerMessageId ? "Latest provider event" : selectedMessage.status === "historical_sent" || selectedMessage.status === "replied" ? "Historical record" : "Submission outcome"}</h3><p>{selectedMessage.lastEvent || "No additional provider event is available."}</p>{selectedMessage.providerMessageId ? <code>{selectedMessage.providerMessageId}</code> : <span>{selectedMessage.status === "historical_sent" || selectedMessage.status === "replied" ? "Recorded from your report. Delivery and inbox placement were not independently verified." : "No usable provider message ID is available. Check Brevo logs before attempting any further send."}</span>}</div><div className="modal-actions"><button className="button button-secondary" onClick={() => setSelectedMessage(null)}>Close</button>{selectedMessage.providerMessageId ? <button className="button button-primary" disabled={!!pending} onClick={() => { void refreshMessage(selectedMessage); }}><RefreshCw size={16} className={pending ? "spin" : ""} />Check provider status</button> : null}</div></Modal> : null}
    {searchOpen ? <Modal title="Find something in your workspace" onClose={() => setSearchOpen(false)}><div className="search-modal-content"><label className="search-input"><Search size={19} /><span className="sr-only">Search your workspace</span><input autoFocus value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Search contacts, drafts and emails" /></label>{searchQuery.trim() ? <div className="search-results">{contacts.filter(contact => `${contact.name} ${contact.email} ${contact.company}`.toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 5).map(contact => <button key={contact.id} onClick={() => { setSearchOpen(false); openProfile(contact); }}><UsersRound size={18} /><span><strong>{contact.name}</strong><small>{contact.email}</small></span><ArrowRight size={15} /></button>)}{drafts.filter(draft => draft.subject.toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 5).map(draft => <button key={draft.id} onClick={() => { setSearchOpen(false); editDraft(draft); }}><FilePenLine size={18} /><span><strong>{draft.subject}</strong><small>Saved draft</small></span><ArrowRight size={15} /></button>)}{messages.filter(message => message.subject.toLowerCase().includes(searchQuery.toLowerCase())).slice(0, 5).map(message => <button key={message.id} onClick={() => { setSearchOpen(false); setSelectedMessage(message); }}><Mail size={18} /><span><strong>{message.subject}</strong><small>{STATUS[message.status]}</small></span><ArrowRight size={15} /></button>)}{![...contacts.map(contact => `${contact.name} ${contact.email} ${contact.company}`), ...drafts.map(draft => draft.subject), ...messages.map(message => message.subject)].some(text => text.toLowerCase().includes(searchQuery.toLowerCase())) ? <p className="no-results">No matches yet. Try a different name or subject.</p> : null}</div> : <p className="search-tip">Look up a person, business, email address or subject.</p>}</div></Modal> : null}
  </div>;
}

function Stat({ icon, label, value, detail }: { icon: ReactNode; label: string; value: number; detail: string }) { return <div className="stat-card"><div className="stat-label"><span>{label}</span>{icon}</div><strong>{value.toString().padStart(2, "0")}</strong><p>{detail}</p></div>; }
function CheckItem({ done, children }: { done: boolean; children: ReactNode }) { return <div className={`check-item ${done ? "check-done" : ""}`}><span>{done ? <Check size={12} strokeWidth={2.5} /> : <span />}</span>{children}</div>; }
function ListToolbar({ count, noun, query, onQuery, placeholder }: { count: number; noun: string; query: string; onQuery: (value: string) => void; placeholder: string }) { return <div className="list-toolbar"><span><strong>{count}</strong> {noun}{count === 1 ? "" : "s"}</span><label className="list-search"><Search size={16} /><span className="sr-only">{placeholder}</span><input value={query} onChange={event => onQuery(event.target.value)} placeholder={placeholder} /></label></div>; }
