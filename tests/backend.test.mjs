// Offline tests only. Every Brevo request is intercepted by the test fetcher.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";

globalThis.fetch = async () => { throw new Error("Unexpected network request in offline backend tests."); };

const root = resolve(import.meta.dirname, "..");
const moduleCache = new Map();
const dataModule = (source) => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
globalThis.__mailTestEnv = {};
globalThis.__mailTestUser = null;
async function sourceModule(path) {
  const filename = resolve(root, path);
  if (moduleCache.has(filename)) return moduleCache.get(filename);
  let source = ts.transpileModule(await readFile(filename, "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: false } }).outputText;
  const imports = [...source.matchAll(/from ["']([^"']+)["']/g)];
  for (const [, specifier] of imports) {
    let replacement;
    if (specifier === "./database") replacement = dataModule("export function getDatabase(){return globalThis.__mailTestEnv.DB;}");
    else if (specifier === "./auth") replacement = dataModule("export async function getCurrentUser() { return globalThis.__mailTestUser; }");
    else if (specifier.startsWith(".")) replacement = await sourceModule(resolve(dirname(filename), `${specifier}.ts`));
    if (replacement) source = source.replaceAll(`from "${specifier}"`, `from "${replacement}"`).replaceAll(`from '${specifier}'`, `from '${replacement}'`);
  }
  const url = dataModule(source); moduleCache.set(filename, url); return url;
}
const validation = await import(await sourceModule("lib/validation.ts"));
const brevo = await import(await sourceModule("lib/brevo.ts"));
const mail = await import(await sourceModule("lib/server-mail.ts"));
const server = await import(await sourceModule("lib/server.ts"));
const { DEFAULT_SETTINGS } = await import(await sourceModule("lib/types.ts"));
const sender = await import(await sourceModule("lib/sender.ts"));
const template = await import(await sourceModule("lib/email-template.ts"));
const OWNED_SETTINGS = { ...DEFAULT_SETTINGS, senderEmail: "hello@example.dev" };

class TestD1 {
  constructor(sql) { this.sql = new DatabaseSync(":memory:"); this.sql.exec(sql); }
  prepare(sql) {
    const statement = this.sql.prepare(sql); let values = [];
    const query = {
      bind(...bound) { values = bound; return query; },
      async first() { return statement.get(...values) ?? null; },
      async all() { return { results: statement.all(...values), success: true }; },
      async run() { const result = statement.run(...values); return { meta: { changes: Number(result.changes) }, success: true }; },
    };
    return query;
  }
  async batch(statements) { this.sql.exec("BEGIN"); try { const result = await Promise.all(statements.map((statement) => statement.run())); this.sql.exec("COMMIT"); return result; } catch (error) { this.sql.exec("ROLLBACK"); throw error; } }
}
let migrationSql;
async function database() {
  if (!migrationSql) {
    const files = (await readdir(resolve(root, "tests/fixtures/sqlite"))).filter((file) => file.endsWith(".sql")).sort();
    assert.ok(files.length, "Generate the D1 migration before running backend tests.");
    migrationSql = (await Promise.all(files.map((file) => readFile(resolve(root, "tests/fixtures/sqlite", file), "utf8")))).join("\n");
  }
  return new TestD1(migrationSql);
}
const rejected = (status) => (error) => error instanceof Error && error.status === status;
async function fixture() {
  const db = await database(); const ctx = { db, ownerId: "owner-a", apiKey: "fake-brevo-test-key" };
  const contact = await mail.createContact(ctx, { name: "Example Client", company: "Example", email: "client@example.com", basis: "requested", evidence: "Client explicitly requested a proposal in this test fixture.", status: "active", notes: "" });
  const draft = await mail.saveDraft(ctx, { contactId: contact.id, subject: "Your requested website proposal", body: "Hello, here is the proposal you requested." });
  const send = { draftId: draft.id, idempotencyKey: crypto.randomUUID(), confirmed: true, reviewedDraftUpdatedAt: draft.updatedAt, reviewedRecipientEmail: contact.email, reviewedSettings: { ...DEFAULT_SETTINGS } };
  return { ctx, contact, draft, send };
}
function providerMock(outcome = "accepted", events = [], options = {}) {
  const settings = options.settings ?? DEFAULT_SETTINGS;
  let sends = 0; const bodies = []; const requests = [];
  const fetcher = async (url, init = {}) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, "https://api.brevo.com");
    assert.equal(init.headers["api-key"], "fake-brevo-test-key");
    requests.push(parsed);
    if (parsed.pathname === "/v3/senders") return Response.json({ senders: [{ active: options.senderActive !== false, email: settings.senderEmail }] });
    if (parsed.pathname.startsWith("/v3/senders/domains/")) return Response.json({ domain: settings.senderEmail.split("@")[1], verified: true, authenticated: options.domainAuthenticated !== false });
    if (parsed.pathname === "/v3/smtp/statistics/events") return Response.json({ events });
    assert.equal(parsed.pathname, "/v3/smtp/email"); assert.equal(init.method, "POST");
    sends++; bodies.push(JSON.parse(init.body));
    await options.onSend?.();
    if (outcome === "timeout") throw new Error("simulated disconnect");
    if (outcome === "server-error") return Response.json({ message: "private upstream error" }, { status: 503 });
    if (outcome === "rejected") return Response.json({ message: "private upstream error" }, { status: 400 });
    if (outcome === "missing-id") return Response.json({}, { status: 201 });
    return Response.json({ messageId: "<offline-test@example.com>" }, { status: 201 });
  };
  return { fetcher, bodies, requests, get sends() { return sends; } };
}
async function withFetch(mock, run) { const previous = globalThis.fetch; globalThis.fetch = mock.fetcher; try { return await run(); } finally { globalThis.fetch = previous; } }

test("generated outreach migration preserves existing contacts with constant defaults", async () => {
  const files = (await readdir(resolve(root, "tests/fixtures/sqlite"))).filter(file => file.endsWith(".sql")).sort();
  assert.ok(files.length >= 2, "Outreach fields require a new migration after the existing schema.");
  const db = new TestD1(await readFile(resolve(root, "tests/fixtures/sqlite", files[0]), "utf8"));
  db.sql.prepare("INSERT INTO mail_contacts (id, owner_id, name, company, email, basis, evidence, status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("legacy-contact", "owner-a", "Legacy Client", "Legacy", "legacy@example.com", "conversation", "Existing conversation", "active", "Keep these notes", "2026-11-01T12:00:00Z");
  for (const file of files.slice(1)) {
    const sql = await readFile(resolve(root, "tests/fixtures/sqlite", file), "utf8");
    assert.ok(!/\b(?:INSERT|UPDATE|DELETE|DROP)\b/i.test(sql), "Migration must remain additive and schema-only.");
    db.sql.exec(sql);
  }
  const [contact] = (await mail.workspace({ db, ownerId: "owner-a" })).contacts;
  assert.equal(contact.id, "legacy-contact"); assert.equal(contact.notes, "Keep these notes");
  assert.equal(contact.pipelineStage, "new"); assert.equal(contact.followUpsPaused, false);
  assert.equal(contact.nextActionOn, null); assert.equal(contact.lastReplyAt, null); assert.equal(contact.replyNote, "");
  assert.equal(db.sql.prepare("SELECT follow_ups_paused FROM mail_contacts").get().follow_ups_paused, 0);
});

test("contact create and partial patch persist outreach fields, preserve omissions, and allow clearing", async () => {
  const db = await database(); const ctx = { db, ownerId: "owner-a" };
  const outreach = { pipelineStage: "interested", nextActionOn: "2028-02-29", followUpsPaused: true, lastReplyAt: "2026-11-10T08:30:00+01:00", replyNote: "Asked for a scoped proposal." };
  const contact = await mail.createContact(ctx, { name: "Client", email: "client@example.com", ...outreach });
  for (const [field, value] of Object.entries(outreach)) assert.equal(contact[field], value);
  assert.equal(db.sql.prepare("SELECT follow_ups_paused FROM mail_contacts WHERE id = ?").get(contact.id).follow_ups_paused, 1);
  const saved = await mail.patchContact(ctx, contact.id, { notes: "Keep in touch" });
  assert.equal(saved.notes, "Keep in touch");
  for (const [field, value] of Object.entries(outreach)) assert.equal(saved[field], value);
  assert.deepEqual((await mail.workspace(ctx)).contacts[0], saved);
  const cleared = await mail.patchContact(ctx, contact.id, { nextActionOn: null, lastReplyAt: null, replyNote: "", followUpsPaused: false, pipelineStage: "proposal" });
  assert.equal(cleared.nextActionOn, null); assert.equal(cleared.lastReplyAt, null); assert.equal(cleared.replyNote, "");
  assert.equal(cleared.followUpsPaused, false); assert.equal(cleared.pipelineStage, "proposal");
  assert.deepEqual((await mail.workspace(ctx)).contacts[0], cleared);
});

test("contact validation rejects invalid calendar dates, stages, booleans, reply instants and long notes", async () => {
  const { ctx, contact } = await fixture();
  const invalid = [
    ...["2026-02-29", "2100-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-11-00", "0000-01-01", "2026-1-01", "2026-11-10T00:00:00Z", "", 20261110].map(nextActionOn => ({ nextActionOn })),
    ...["Replied", "delivered", "won", "", null, ["new"], {}].map(pipelineStage => ({ pipelineStage })),
    ...["true", "false", 0, 1, null, {}, []].map(followUpsPaused => ({ followUpsPaused })),
    ...["2026-11-10", "2026-11-10T12:30:00", "2026-02-29T12:30:00Z", "2026-11-10T24:30:00Z", "2026-11-10T12:60:00Z", "2026-11-10T12:00:00+25:00", "", 123].map(lastReplyAt => ({ lastReplyAt })),
    { replyNote: "a".repeat(5001) }, { replyNote: null },
  ];
  for (const payload of invalid) await assert.rejects(mail.patchContact(ctx, contact.id, payload), rejected(400), JSON.stringify(payload).slice(0, 160));
  for (const nextActionOn of ["2028-02-29", "2000-02-29", "2026-11-30"]) assert.equal((await mail.patchContact(ctx, contact.id, { nextActionOn })).nextActionOn, nextActionOn);
  for (const pipelineStage of ["new", "replied", "interested", "proposal"]) assert.equal((await mail.patchContact(ctx, contact.id, { pipelineStage })).pipelineStage, pipelineStage);
});

test("outreach fields remain owner-isolated and recording replies keeps provider delivery evidence", async () => {
  const { ctx, contact, send } = await fixture(); const other = { ...ctx, ownerId: "owner-b" };
  await assert.rejects(mail.patchContact(other, contact.id, { pipelineStage: "replied", replyNote: "not mine", lastReplyAt: "2026-11-10T10:00:00Z" }), rejected(404));
  await withFetch(providerMock("accepted", [{ date: "2026-11-10T09:00:00Z", email: contact.email, event: "delivered", messageId: "<offline-test@example.com>" }]), async () => {
    const submitted = await mail.sendMessage(ctx, send);
    const delivered = await mail.refreshMessage(ctx, submitted.id);
    assert.equal(delivered.status, "delivered");
    await mail.patchContact(ctx, contact.id, { pipelineStage: "replied", lastReplyAt: "2026-11-10T10:00:00Z", replyNote: "Please share a proposal." });
    await mail.patchContact(ctx, contact.id, { pipelineStage: "interested" });
    await mail.patchContact(ctx, contact.id, { pipelineStage: "proposal" });
    assert.deepEqual({ ...(await mail.workspace(ctx)).messages[0] }, delivered);
    assert.equal((await mail.workspace(other)).contacts.length, 0); assert.equal((await mail.workspace(other)).messages.length, 0);
  });
});

test("all submitted draft claims disappear from workspace while message history and unsent drafts remain", async () => {
  for (const [outcome, status] of [["accepted", "accepted"], ["timeout", "unknown"], ["rejected", "failed"]]) {
    const { ctx, contact, draft, send } = await fixture();
    const pending = await mail.saveDraft(ctx, { contactId: contact.id, subject: "Unsubmitted draft", body: "Still preparing." });
    await withFetch(providerMock(outcome), async () => {
      const submitted = await mail.sendMessage(ctx, send);
      assert.equal(submitted.status, status);
      const result = await mail.workspace(ctx);
      assert.deepEqual(result.drafts.map(item => item.id), [pending.id]);
      assert.equal(result.messages.length, 1); assert.equal(result.messages[0].id, submitted.id);
      assert.equal(ctx.db.sql.prepare("SELECT COUNT(*) AS count FROM mail_drafts WHERE id = ?").get(draft.id).count, 1);
    });
  }
});

test("workspace excludes in-flight claims and matches claims by owner as well as draft id", async () => {
  const { ctx, draft, send } = await fixture();
  const other = { ...ctx, ownerId: "owner-b" };
  ctx.db.sql.prepare("INSERT INTO mail_messages (id, owner_id, contact_id, draft_id, recipient_email, sender_email, subject, body, status, last_event, sent_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run("other-owner-claim", other.ownerId, draft.contactId, draft.id, "client@example.com", DEFAULT_SETTINGS.senderEmail, "Other", "Other", "unknown", "Other owner claim", "2026-11-10T10:00:00Z", "2026-11-10T10:00:00Z");
  assert.equal((await mail.workspace(ctx)).drafts.length, 1);
  await withFetch(providerMock("accepted", [], { onSend: async () => {
    assert.equal((await mail.workspace(ctx)).drafts.length, 0);
    assert.equal((await mail.workspace(ctx)).messages[0].status, "submitting");
  } }), async () => { await mail.sendMessage(ctx, send); });
  assert.equal((await mail.workspace(other)).messages.length, 1);
});

test("accepted send consumes its reminder; unknown and failed sends keep it and do not auto-retry", async () => {
  for (const [outcome, expected] of [["accepted", null], ["timeout", "2026-11-15"], ["rejected", "2026-11-15"]]) {
    const { ctx, contact, send } = await fixture();
    await mail.patchContact(ctx, contact.id, { nextActionOn: "2026-11-15", followUpsPaused: true });
    const mock = providerMock(outcome);
    await withFetch(mock, async () => {
      await mail.sendMessage(ctx, send); await mail.sendMessage(ctx, send);
      const saved = (await mail.workspace(ctx)).contacts.find(item => item.id === contact.id);
      assert.equal(saved.nextActionOn, expected); assert.equal(saved.followUpsPaused, true);
      assert.equal(mock.sends, 1);
    });
  }
});

test("accepted send preserves a reminder edited while provider submission is in progress", async () => {
  const { ctx, contact, send } = await fixture();
  await mail.patchContact(ctx, contact.id, { nextActionOn: "2026-11-15" });
  await withFetch(providerMock("accepted", [], { onSend: async () => { await mail.patchContact(ctx, contact.id, { nextActionOn: "2026-11-20" }); } }), async () => {
    assert.equal((await mail.sendMessage(ctx, send)).status, "accepted");
  });
  assert.equal((await mail.workspace(ctx)).contacts.find(item => item.id === contact.id).nextActionOn, "2026-11-20");
});

test("Gmail requested sender and Reply-to allowed; invalid emails and header injection rejected", () => {
  assert.equal(DEFAULT_SETTINGS.senderEmail, "example.sender@gmail.com");
  assert.equal(DEFAULT_SETTINGS.replyTo, "example.sender@gmail.com");
  assert.deepEqual(validation.validateSettings(DEFAULT_SETTINGS), DEFAULT_SETTINGS);
  assert.deepEqual(validation.validateSettings(OWNED_SETTINGS), OWNED_SETTINGS);
  assert.equal(sender.usesBrevoRewrite(DEFAULT_SETTINGS.senderEmail), true);
  assert.equal(sender.usesBrevoRewrite("someone@yahoo.co.uk"), true);
  assert.equal(sender.usesBrevoRewrite(OWNED_SETTINGS.senderEmail), false);
  assert.throws(() => validation.validateDraft({ contactId: "x", subject: "Hello\r\nBcc: other@example.com", body: "test" }), rejected(400));
  assert.throws(() => validation.email("a@example.com,b@example.com"), rejected(400));
});
test("PDF validation checks bytes and size, and eligibility needs actual evidence", () => {
  const content = Buffer.from("%PDF-1.7\nfixture").toString("base64");
  assert.deepEqual(validation.validateAttachment({ name: "CV.pdf", content }), { name: "CV.pdf", content });
  assert.throws(() => validation.validateAttachment({ name: "CV.pdf", content: Buffer.from("hello").toString("base64") }), rejected(400));
  assert.throws(() => validation.validateAttachment({ name: "../CV.pdf", content }), rejected(400));
  assert.throws(() => validation.assertSendable({ status: "active", basis: "unverified", evidence: "Public address" }), rejected(409));
  assert.throws(() => validation.assertSendable({ status: "active", basis: "requested", evidence: " " }), rejected(409));
  assert.throws(() => validation.assertSendable({ status: "closed", basis: "requested", evidence: "Asked" }), rejected(409));
});

test("email design escapes authored HTML and preserves text paragraphs and line breaks", () => {
  const html = template.renderEmailHtml({ ...DEFAULT_SETTINGS, senderName: '<img src=x onerror="alert(1)">' }, 'A <script>alert(1)</script> & "quote"', 'Hi there,\r\n\r\nA <b>literal</b> & safe message.\r\nNext line.\r\n\r\nBest,\r\nAbdullah');
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;b&gt;literal&lt;/b&gt; &amp; safe message.<br>Next line."));
  assert.ok(html.includes("Best,<br>Abdullah"));
  assert.ok(html.includes('role="presentation"'));
  assert.ok(html.includes("GAZI DEV"));
});

test("email links retain escaped query strings and do not turn unsafe protocols into links", () => {
  const html = template.renderEmailHtml(DEFAULT_SETTINGS, "Links", 'See (https://example.com/work?one=1&two=2).\n\nhttps://example.com/Project_(demo)\n\nUse javascript:alert(1) as literal text.');
  assert.ok(html.includes('href="https://example.com/work?one=1&amp;two=2"'));
  assert.ok(html.includes('href="https://example.com/Project_(demo)"'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(!html.includes("<img"));
  assert.ok(!html.includes("<iframe"));
  const trailing = ")".repeat(10000);
  const long = template.renderEmailHtml(DEFAULT_SETTINGS, "Long punctuation", `https://example.com/work${trailing}`);
  assert.ok(long.includes('href="https://example.com/work"'));
  assert.ok(long.includes(`</a>${trailing}</p>`));
});
test("connection requires exact active sender and strict authenticated/verified domain", async () => {
  const inactive = async (url) => Response.json(url.includes("domains/") ? { domain: "example.dev", verified: true, authenticated: true } : { senders: [{ active: false, email: OWNED_SETTINGS.senderEmail }] });
  assert.equal((await brevo.checkBrevo("test", OWNED_SETTINGS, inactive)).senderVerified, false);
  const unauthenticated = async (url) => Response.json(url.includes("domains/") ? { domain: "example.dev", verified: true, authenticated: false } : { senders: [{ active: true, email: OWNED_SETTINGS.senderEmail }] });
  const result = await brevo.checkBrevo("test", OWNED_SETTINGS, unauthenticated);
  assert.equal(result.senderVerified, true); assert.equal(result.domainAuthenticated, false); assert.ok(result.error);
  assert.equal(result.senderMode, "authenticated_domain"); assert.equal(result.warning, null); assert.equal(sender.connectionReady(result), false);
  assert.equal((await brevo.checkBrevo(undefined, DEFAULT_SETTINGS, () => { throw Error("must not call"); })).configured, false);
});

test("verified Gmail uses sender rewriting without a Gmail domain-auth lookup", async () => {
  const mock = providerMock();
  const result = await brevo.checkBrevo("fake-brevo-test-key", DEFAULT_SETTINGS, mock.fetcher);
  assert.equal(result.configured, true); assert.equal(result.senderVerified, true);
  assert.equal(result.domainAuthenticated, false); assert.equal(result.senderMode, "brevo_rewrite");
  assert.equal(result.error, null); assert.ok(result.warning.includes("replace"));
  assert.equal(sender.connectionReady(result), true);
  assert.equal(mock.requests.length, 1); assert.equal(mock.requests[0].pathname, "/v3/senders");
  assert.equal(mock.requests[0].searchParams.get("domain"), "gmail.com");
});

test("unverified Gmail cannot send and still never requests Gmail domain configuration", async () => {
  const { ctx, send } = await fixture(); const mock = providerMock("accepted", [], { senderActive: false });
  await withFetch(mock, async () => { await assert.rejects(mail.sendMessage(ctx, send), rejected(409)); });
  assert.equal(mock.sends, 0); assert.equal(mock.requests.length, 1);
  const result = await mail.workspace(ctx);
  assert.equal(result.connection.senderMode, "brevo_rewrite"); assert.equal(result.connection.domainAuthenticated, false);
  assert.equal(sender.connectionReady(result.connection), false);
});

test("a different active Gmail sender does not verify the exact requested Gmail address", async () => {
  const result = await brevo.checkBrevo("test", DEFAULT_SETTINGS, async () => Response.json({ senders: [{ active: true, email: "someoneelse@gmail.com" }] }));
  assert.equal(result.senderVerified, false); assert.equal(sender.connectionReady(result), false);
});

test("owned-domain sending remains blocked without domain authentication", async () => {
  const { ctx, send } = await fixture(); const mock = providerMock("accepted", [], { settings: OWNED_SETTINGS, domainAuthenticated: false });
  await mail.saveSettings(ctx, OWNED_SETTINGS);
  await withFetch(mock, async () => { await assert.rejects(mail.sendMessage(ctx, { ...send, reviewedSettings: OWNED_SETTINGS }), rejected(409)); });
  assert.equal(mock.sends, 0); assert.equal(mock.requests.length, 2);
});

test("temporary soft bounces do not permanently suppress a recipient", () => {
  for (const event of ["soft_bounce", "softBounces", "soft-bounce"]) {
    const status = validation.mapBrevoEvent(event);
    assert.equal(status, "deferred");
    assert.equal(validation.isSuppressed(status), false);
  }
  assert.equal(validation.mapBrevoEvent("hard_bounce"), "bounced");
  assert.equal(validation.mapBrevoEvent("spam"), "complaint");
  assert.equal(validation.mapBrevoEvent("opened"), null);
});
test("private APIs require auth and same-origin JSON mutations; errors redact secrets", async () => {
  globalThis.__mailTestEnv.DB = await database();
  globalThis.__mailTestUser = null;
  await assert.rejects(server.context(new Request("https://mail.test/api/workspace")), rejected(401));
  globalThis.__mailTestUser = { userId: "owner-a", email: "test@example.com" };
  await assert.rejects(server.context(new Request("https://mail.test/api/settings", { method: "PUT", headers: { origin: "https://attacker.test", "content-type": "application/json" } }), true), rejected(403));
  await assert.rejects(server.context(new Request("https://mail.test/api/settings", { method: "PUT", headers: { origin: "https://mail.test", "content-type": "text/plain" } }), true), rejected(415));
  const response = await server.route(async () => { throw new Error("secret: fake-brevo-test-key"); });
  assert.equal(response.status, 500); assert.ok(!(await response.text()).includes("fake-brevo"));
});
test("data isolation and history import use actual generated schema, no delivery invented", async () => {
  const { ctx, contact, draft } = await fixture();
  const other = { ...ctx, ownerId: "owner-b" };
  assert.equal((await mail.workspace(other)).contacts.length, 0);
  await assert.rejects(mail.patchContact(other, contact.id, { notes: "leak" }), rejected(404));
  await assert.rejects(mail.deleteDraft(other, draft.id), rejected(404));
  await mail.importHistory(ctx); const twice = await mail.importHistory(ctx);
  assert.equal(twice.messages.length, 2);
  assert.ok(twice.messages.every((message) => message.providerMessageId === null));
  assert.equal(twice.contacts.find((item) => item.company === "Example Studio").status, "closed");
  assert.equal(twice.messages.find((item) => item.status === "replied").lastEvent.includes("selected other candidates"), true);
  assert.equal((await mail.workspace(other)).messages.length, 0);
  assert.ok(twice.messages.every((message) => message.senderEmail === "support@randompicksng.com"));
});
test("missing secret and stale review snapshots prevent any provider send", async () => {
  const { ctx, send } = await fixture(); const mock = providerMock();
  await withFetch(mock, async () => {
    await assert.rejects(mail.sendMessage({ ...ctx, apiKey: undefined }, send), rejected(503));
    await assert.rejects(mail.sendMessage(ctx, { ...send, reviewedDraftUpdatedAt: "stale" }), rejected(409));
    await assert.rejects(mail.sendMessage(ctx, { ...send, reviewedRecipientEmail: "different@example.com" }), rejected(409));
    await assert.rejects(mail.sendMessage(ctx, { ...send, reviewedSettings: { ...DEFAULT_SETTINGS, replyTo: "changed@gmail.com" } }), rejected(409));
  });
  assert.equal(mock.sends, 0);
});
test("concurrent double click and changed key cannot submit the same draft twice", async () => {
  const { ctx, send } = await fixture(); const mock = providerMock();
  await withFetch(mock, async () => {
    const results = await Promise.all([mail.sendMessage(ctx, send), mail.sendMessage(ctx, send)]);
    assert.equal(mock.sends, 1); assert.equal(results[0].id, results[1].id);
    const again = await mail.sendMessage(ctx, { ...send, idempotencyKey: crypto.randomUUID() });
    assert.equal(mock.sends, 1); assert.equal(again.status, "accepted");
    assert.equal(again.providerMessageId, "<offline-test@example.com>");
    assert.equal(again.senderEmail, DEFAULT_SETTINGS.senderEmail);
    assert.ok(again.lastEvent.includes("Brevo may replace the actual From"));
    assert.equal(mock.bodies[0].to.length, 1); assert.equal(mock.bodies[0].replyTo.email, DEFAULT_SETTINGS.replyTo);
    assert.equal(mock.bodies[0].sender.email, DEFAULT_SETTINGS.senderEmail);
    assert.equal(mock.bodies[0].htmlContent, template.renderEmailHtml(DEFAULT_SETTINGS, "Your requested website proposal", "Hello, here is the proposal you requested."));
    assert.equal(mock.bodies[0].textContent, undefined);
  });
});
test("uncertain timeouts and 5xx stay unknown; definite 4xx is failed; none auto-retry", async () => {
  for (const [outcome, status] of [["timeout", "unknown"], ["server-error", "unknown"], ["missing-id", "unknown"], ["rejected", "failed"]]) {
    const { ctx, send } = await fixture(); const mock = providerMock(outcome);
    await withFetch(mock, async () => {
      assert.equal((await mail.sendMessage(ctx, send)).status, status);
      assert.equal((await mail.sendMessage(ctx, send)).status, status);
      assert.equal(mock.sends, 1);
    });
  }
});
test("spam suppresses recipient even if a later event says delivered; opens do not mean read", async () => {
  const { ctx, contact, send } = await fixture();
  const messageId = "<offline-test@example.com>";
  const events = [{ date: "2026-11-08T10:00:00Z", email: contact.email, event: "spam", messageId }, { date: "2026-11-08T11:00:00Z", email: contact.email, event: "delivered", messageId }];
  const mock = providerMock("accepted", events);
  await withFetch(mock, async () => {
    const submitted = await mail.sendMessage(ctx, send);
    const refreshed = await mail.refreshMessage(ctx, submitted.id);
    assert.equal(refreshed.status, "complaint");
    assert.ok(refreshed.lastEvent.includes("Brevo may replace the actual From"));
    assert.equal((await mail.workspace(ctx)).contacts.find((item) => item.id === contact.id).status, "do_not_contact");
    await assert.rejects(mail.patchContact(ctx, contact.id, { status: "active" }), rejected(409));
    const followup = await mail.saveDraft(ctx, { contactId: contact.id, subject: "Follow-up", body: "test" });
    await assert.rejects(mail.sendMessage(ctx, { ...send, draftId: followup.id, idempotencyKey: crypto.randomUUID(), reviewedDraftUpdatedAt: followup.updatedAt }), rejected(409));
    await assert.rejects(mail.deleteContact(ctx, contact.id), rejected(409));
    assert.equal(mock.sends, 1);
  });
  assert.equal(validation.mapBrevoEvent("opened"), null);
  assert.equal(validation.mapBrevoEvent("uniqueOpened"), null);
  assert.equal(validation.mapBrevoEvent("clicks"), null);
  assert.equal(validation.mapBrevoEvent("hardBounces"), "bounced");
  assert.equal(validation.mapBrevoEvent("softBounces"), "deferred");
});

test("later delivery supersedes a temporary soft bounce without suppressing the contact", async () => {
  const { ctx, contact, send } = await fixture();
  const messageId = "<offline-test@example.com>";
  const events = [
    { date: "2026-11-08T10:00:00Z", email: contact.email, event: "soft_bounce", messageId },
    { date: "2026-11-08T11:00:00Z", email: contact.email, event: "delivered", messageId },
  ];
  await withFetch(providerMock("accepted", events), async () => {
    const submitted = await mail.sendMessage(ctx, send);
    const refreshed = await mail.refreshMessage(ctx, submitted.id);
    assert.equal(refreshed.status, "delivered");
    assert.ok(refreshed.lastEvent.includes("Brevo may replace the actual From"));
    assert.equal((await mail.workspace(ctx)).contacts.find(item => item.id === contact.id).status, "active");
  });
});
