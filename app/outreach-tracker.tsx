"use client";

import { useState } from "react";
import { ArrowRight, CalendarDays, CheckCheck, FilePenLine, MessageSquare, RefreshCw, Search, Send, UsersRound } from "lucide-react";
import { STAGE_LABELS, lagosDay, type ContactProgress, type OutreachStage, type getOutreachSummary } from "@/lib/outreach";

export type OutreachSummary = ReturnType<typeof getOutreachSummary>;
type Actions = { onProfile: (row: ContactProgress) => void; onAction: (row: ContactProgress) => void; busy: boolean };

export function outreachDate(value: string | null) {
  if (!value) return "No reminder";
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : lagosDay(value);
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" }).format(new Date(`${day}T12:00:00+01:00`));
}

export function StageBadge({ stage }: { stage: OutreachStage }) {
  return <span className={`outreach-stage outreach-stage-${stage}`}><span />{STAGE_LABELS[stage]}</span>;
}

function QueueRow({ row, onProfile, onAction, busy, compact = false }: Actions & { row: ContactProgress; compact?: boolean }) {
  const inactive = row.action === "none" || row.action === "wait";
  return <article className={`outreach-row ${row.overdue ? "outreach-overdue" : ""}`}>
    <div className="outreach-person"><button onClick={() => onProfile(row)} className="outreach-name">{row.contact.name}</button><span>{row.contact.company || row.contact.email}</span><StageBadge stage={row.stage} /></div>
    <div className="outreach-when"><strong>{row.action === "check_delivery" ? "Check before emailing" : row.nextActionOn ? outreachDate(row.nextActionOn) : row.action === "draft_initial" || row.action === "review_draft" ? "Ready when you are" : "No date planned"}</strong><span>{row.overdue ? "Overdue · Lagos" : row.due ? "Due today · Lagos" : row.contact.followUpsPaused ? "Reminders paused" : "Lagos time"}</span></div>
    {!compact ? <div className="outreach-row-stats"><span><strong>{row.sentCount}</strong> Brevo sent</span><span><strong>{row.reportedSentCount}</strong> reported</span><span><strong>{row.touchCount ? 1 : 0}</strong> initial · <strong>{row.followUpsSent}</strong> later emails</span><span><strong>{row.drafts.length}</strong> drafts</span><span><strong>{row.deliveredCount}</strong> delivered</span><span><strong>{row.replyRecorded ? 1 : 0}</strong> reply logged</span></div> : null}
    <div className="outreach-row-actions"><button className="button button-secondary button-small" disabled={busy} onClick={() => inactive ? onProfile(row) : onAction(row)}>{inactive ? "View contact" : row.actionLabel}<ArrowRight size={14} /></button>{!compact ? <button className="text-button" onClick={() => onProfile(row)}>View stats</button> : null}</div>
  </article>;
}

export function NextActions({ summary, onViewAll, ...actions }: Actions & { summary: OutreachSummary; onViewAll: () => void }) {
  const actionable = summary.rows.filter(row => !["none", "wait"].includes(row.action));
  return <section className="panel next-actions-panel"><div className="panel-heading"><div><h2>Your next actions</h2><p>{summary.actionsDue} action{summary.actionsDue === 1 ? "" : "s"} due · {summary.draftCount} saved draft{summary.draftCount === 1 ? "" : "s"} · {summary.needsReview} outcome{summary.needsReview === 1 ? "" : "s"} to check</p></div><button className="text-button" onClick={onViewAll}>Open tracker <ArrowRight size={15} /></button></div>{actionable.length ? actionable.slice(0, 3).map(row => <QueueRow key={row.contact.id} row={row} {...actions} compact />) : <div className="outreach-empty"><CalendarDays size={24} /><p>You are up to date. The tracker keeps future reminders and each conversation together.</p><button className="text-button" onClick={onViewAll}>View all contacts <ArrowRight size={14} /></button></div>}</section>;
}

export function OutreachTracker({ summary, onAddContact, onRefreshDelivery, refreshing, refreshProgress, ...actions }: Actions & { summary: OutreachSummary; onAddContact: () => void; onRefreshDelivery: () => void; refreshing: boolean; refreshProgress: string }) {
  const [filter, setFilter] = useState<OutreachStage | "all" | "due">("all");
  const [search, setSearch] = useState("");
  const rows = summary.rows.filter(row => (filter === "all" || filter === "due" ? filter === "all" || row.due : row.stage === filter) && `${row.contact.name} ${row.contact.company} ${row.contact.email}`.toLowerCase().includes(search.toLowerCase()));
  const metrics = [
    { label: "Sent through Brevo", value: summary.sentCount, detail: "Provider message IDs recorded", icon: Send },
    { label: "Saved to-send drafts", value: summary.draftCount, detail: "Pending review; never scheduled", icon: FilePenLine },
    { label: "Actions due", value: summary.actionsDue, detail: "Initial, follow-up or reply reminders", icon: CalendarDays },
    { label: "Contacts replied", value: summary.repliedContacts, detail: "Replies you logged or reported", icon: MessageSquare },
    { label: "Mail-server delivered", value: summary.deliveredCount, detail: "Does not confirm inbox or reading", icon: CheckCheck },
    { label: "Reported sent history", value: summary.reportedSentCount, detail: "Kept separate from provider sends", icon: UsersRound },
  ];
  return <>
    <div className="page-heading"><div><p className="eyebrow">A CLEAR NEXT STEP</p><h1>Your outreach tracker<span className="heading-dot">.</span></h1><p>Know who you have emailed, where things stand, and when to follow up.</p></div><div className="outreach-heading-actions"><button className="button button-secondary" disabled={actions.busy || !summary.sentCount} onClick={onRefreshDelivery}><RefreshCw size={15} className={refreshing ? "spin" : ""} />{refreshing ? "Checking delivery…" : "Refresh recent delivery"}</button><button className="button button-primary" onClick={onAddContact}>Add contact <ArrowRight size={15} /></button></div></div>
    {refreshProgress ? <p className="outreach-refresh-progress" role="status">{refreshProgress}</p> : null}
    <div className="outreach-metrics">{metrics.map(metric => <div className="stat-card" key={metric.label}><div className="stat-label"><span>{metric.label}</span><metric.icon size={18} /></div><strong>{metric.value.toString().padStart(2, "0")}</strong><p>{metric.detail}</p></div>)}</div>
    <section className="panel outreach-queue" aria-labelledby="outreach-queue-title"><div className="panel-heading"><div><h2 id="outreach-queue-title">Who to email next</h2><p>Uncertain sends first, then due reminders and saved drafts. All dates use Lagos time.</p></div></div>
      <div className="outreach-filters" aria-label="Filter contacts by outreach stage"><button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All contacts <span>{summary.rows.length}</span></button><button aria-pressed={filter === "due"} onClick={() => setFilter("due")}>Due now <span>{summary.rows.filter(row => row.due).length}</span></button>{(Object.keys(STAGE_LABELS) as OutreachStage[]).map(stage => <button key={stage} aria-pressed={filter === stage} onClick={() => setFilter(stage)}>{STAGE_LABELS[stage]} <span>{summary.stageCounts[stage]}</span></button>)}</div>
      <label className="outreach-search"><Search size={17} /><span className="sr-only">Search outreach contacts</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Find a person, company or email" /></label>
      {rows.length ? <div>{rows.map(row => <QueueRow key={row.contact.id} row={row} {...actions} />)}</div> : <div className="outreach-empty"><UsersRound size={25} /><p>{summary.rows.length ? "No contacts match this view. Try another stage or search." : "Add your first contact to start tracking a conversation."}</p>{!summary.rows.length ? <button className="button button-secondary" onClick={onAddContact}>Add a contact</button> : null}</div>}
      <div className="outreach-policy"><CalendarDays size={16} /><p>Default reminders: 4 days after the first email, then 7 days after the second. They stop after three recorded emails or a logged reply. You can set a date or pause reminders in each contact. Nothing sends automatically.</p></div>
    </section>
    <section className="outreach-senders" aria-labelledby="sender-stats-title"><div className="section-heading"><h2 id="sender-stats-title">Stats by sender address</h2><span>One configured Brevo sender · previous history kept separate</span></div><div className="sender-stats-grid">{summary.senderStats.map(sender => <article className="panel sender-stat-card" key={sender.email}><div className="sender-stat-heading"><span className={`sender-type ${sender.current ? "sender-current" : ""}`}>{sender.current ? "Current configured sender" : "Previous sender record"}</span><strong>{sender.email}</strong></div><dl><div><dt>Pending to send</dt><dd>{sender.toSend}</dd></div><div><dt>Brevo sent</dt><dd>{sender.sent}</dd></div><div><dt>Reported sent</dt><dd>{sender.reportedSent}</dd></div><div><dt>Mail-server delivered</dt><dd>{sender.delivered}</dd></div><div><dt>Recipients</dt><dd>{sender.recipients}</dd></div><div><dt>Failed</dt><dd>{sender.failed}</dd></div><div><dt>Uncertain</dt><dd>{sender.uncertain}</dd></div></dl><p>Last recorded send: {sender.lastSentAt ? outreachDate(sender.lastSentAt) : "None yet"}</p></article>)}</div><p className="outreach-footnote">Addresses describe stored sender records. Brevo may replace a personal email address in the actual From header. Replies are recorded manually; this workspace does not sync your Gmail inbox.</p></section>
  </>;
}
