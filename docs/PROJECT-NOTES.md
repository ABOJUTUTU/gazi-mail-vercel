# Gazi Mail on Vercel

Private mail workspace for Gazi Dev. Standard Next.js 16, Clerk verified owner authentication, Neon PostgreSQL, and reviewed individual Brevo sending.

The owner is `owner@example.com` by default. Only its verified primary email receives access. `GAZI_MAIL_OWNER_EMAIL` may configure a different owner through the server environment. Caller-supplied identity headers never grant access. Vercel deployment protection is retained.

The new database starts empty; no old contacts, drafts or sent-message history were copied. The optional historical import in the UI remains an explicit user action.

## Setup

Provision separate Neon and Clerk integrations on the linked Vercel project, then pull environment variables without exposing values. Required names are `DATABASE_URL`, `CLERK_SECRET_KEY`, and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`. `BREVO_API_KEY` is optional: without it, contacts and drafts work but sending stays disabled.

```sh
npm ci
npm run db:migrate
npm run dev
```

Create the owner account through `/signup` and verify its email. Passwords and authentication sessions are managed by Clerk. Mail records are scoped to the server-authorized owner in Neon. Clerk currently uses a development instance suitable for this private beta; production activation requires the provider's production-domain setup.

## Verification

```sh
npm run typecheck
node --test tests/backend.test.mjs tests/outreach.test.mjs tests/owner.test.mjs
node --env-file=.env.local --experimental-strip-types --test tests/postgres.test.mjs
npm run build
```

The PostgreSQL tests intercept every Brevo request with a fake provider key; no real email is sent. They verify persistence, owner isolation, transaction rollback, unique send claims, and null-safe reminder consumption.

Sending requires saved drafts, explicit review snapshots, manual per-recipient confirmation, eligible contact evidence, and an active verified sender. Unique draft and idempotency-key claims happen before provider submission. Uncertain outcomes are never automatically retried. Sender/recipient snapshots and delivery evidence remain separate from manually reported historical sends.

Gmail requested sender addresses are rewritten by Brevo; Gmail remains the reply address. Inbox placement is not guaranteed. Replies are recorded manually; this app does not sync a Gmail inbox.

Keep `.env*`, `.dev.vars*`, test/browser profiles, and private exports out of source uploads. The deployment excludes `.env*` and `.qa`.
