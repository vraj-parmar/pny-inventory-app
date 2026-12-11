# 16 — Architecture

> **Status, December 2026.** The Google Sheets row in the stack table describes the backup mirror, which was removed in the August 2026 reset. [README.md](../README.md#what-was-actually-built) lists what the app does now.

How the system is built, and the three mechanisms that keep it correct under
concurrent use: **transactions with row locks**, **idempotency keys**, and
**audit-in-transaction**.

Satisfies NFR-04 to NFR-07, NFR-12.

---

## Stack

| Layer | Choice | Why |
|---|---|---|
| Framework | Next.js 15, App Router, Server Components | Server-side role checks without shipping logic to the client |
| Language | TypeScript, `strict` | End-to-end types from schema to component |
| Hosting | Vercel | Zero-config deploys, preview environments per branch |
| UI | React 19 + Tailwind CSS | Mobile-first shell; see [14](14-ui-and-navigation.md) |
| Database | PostgreSQL on Neon, pooled | Real transactions and real constraints — the whole point of v2 |
| ORM | Prisma | Typed schema plus migrations |
| Auth | Auth.js (NextAuth v5), Google provider, database sessions | Instant revocation on deactivation |
| Validation | Zod | One schema per operation boundary |
| Spreadsheet | Google Sheets API via service account | Backup mirror ([17](archive/17-backup-and-exports.md)) |
| Files | SheetJS | XLSX exports |

**Serverless connection pooling is not optional.** Each Vercel function instance
opens its own connection; without a pooler the database runs out of slots under the
concurrency of a busy desk. Prisma connects through Neon's pooled endpoint, with the
direct endpoint reserved for migrations.

---

## Request flow

```mermaid
flowchart TD
    A[Browser] --> B[Edge middleware: session exists?]
    B -->|no| C[Redirect to sign-in]
    B -->|yes| D[Server component / server action]
    D --> E[Service layer]
    E --> F[capability + gender scope]
    F --> G[Zod validation]
    G --> H[Transaction: row locks → mutation → audit row]
    H --> I[Postgres]
```

### Layering

| Layer | Holds | Never holds |
|---|---|---|
| Route / page | Rendering, layout gating | Business rules |
| Server action | Input shape, calls one service operation | Direct database access |
| **Service** | Permissions, validation, transactions, audit | React, request objects |
| Data | Prisma client, query helpers, safe selectors | Business rules |

**The service layer is the only security boundary.** Middleware is an optimisation;
layout gating is a UX affordance. A route added later that forgets a check still
cannot bypass the service. See [12](12-access-control.md#enforcement).

---

## Correctness mechanisms

### 1. Transactions with row locks (NFR-05)

Anything touching availability runs inside a single database transaction that:

1. Takes a row lock on each affected `Item`, **ordered by item id** — a consistent
   order across all operations, so two transactions touching the same pair of items
   can never deadlock by grabbing them in opposite orders.
2. Re-reads live quantities. The client's numbers are a starting point, never a fact.
3. Applies the change.
4. Writes the audit row.

This replaces v1's Apps Script `LockService`, which serialised *all* writes globally.
Row locks let two desks serving different items proceed in parallel and only
serialise when they genuinely contend.

A lock wait that times out returns `CONFLICT` — "someone else was editing this, try
again" — rather than hanging the volunteer's phone.

### 2. Idempotency (NFR-06)

Every transaction-creating submit carries a client-generated `requestId` (uuid v4),
enforced by a unique constraint. A repeat — double-tap, retry on bad signal, browser
replay — hits the constraint, and the service returns the **original transaction's
result** rather than an error.

Single-row state transitions need no key: the state guard already makes a repeat a
no-op, which is exactly what idempotency means there
([05](05-state-machines.md#cross-cutting-rules)).

The `requestId` is generated when the form is *opened*, not when it is submitted.
Generating it at submit time would mint a fresh id on every retry and defeat the
mechanism entirely.

### 3. Audit in the same transaction (NFR-07)

The audit row is written by the same transaction as the change. If the change
commits, the audit commits; if the audit write fails, the change rolls back. There is
no code path that mutates without recording.

Enforced structurally: mutations go through a service helper that takes the audit
payload as a **required argument**. Forgetting to audit is a type error, not a
review catch.

---

## Online-only, and failing loudly (NFR-04)

There is no offline write queue. Queued writes against a shared stock count mean sync
conflicts and overselling, and resolving those correctly is a larger problem than the
rest of this app combined.

Instead:

| Behaviour | Requirement |
|---|---|
| Connectivity is monitored | A persistent banner appears when it drops |
| Primary actions disable while offline | A volunteer cannot submit into the void |
| Failures are explicit | Never a success toast for a request that did not land |
| Retry is manual and safe | Same `requestId`, so a retry cannot double-book |
| The fallback is documented | Paper or the Sheet mirror, then re-entry — see [18](18-operations-runbook.md) |

The worst possible outcome is a volunteer believing a check-out succeeded when it did
not. Everything above exists to make that impossible.

---

## Environments

| Environment | Neon branch | Auth | Notes |
|---|---|---|---|
| Local | **`dev`** | Google OAuth, `localhost:3000` callback | Seed script provides a sample directory and catalogue |
| Tests | **`test`** | — | `src/lib/db.ts` **throws** under Vitest unless `TEST_DATABASE_URL` is set |
| Preview | branch per pull request | Same client, preview callback | Never points at production data |
| Production | **`production`** | Production OAuth client | Point-in-time recovery enabled |

**Nothing but the production deployment touches the production branch.** Three
separate branches exist for one reason: the seed script can overwrite records, and
integration tests write audit rows that are **append-only and therefore impossible
to clean up**. A stray local run against production leaves permanent litter in the
one table that is supposed to be trustworthy.

That is a guarantee rather than a convention: `src/lib/db.ts` refuses to start under
Vitest without `TEST_DATABASE_URL`, rather than falling back to `DATABASE_URL`.

Branches are cheap and copy-on-write, so `dev` starts as a snapshot of production
and can be reset whenever it drifts.

### Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Pooled connection |
| `DIRECT_DATABASE_URL` | Migrations only |
| `NEXTAUTH_URL`, `NEXTAUTH_SECRET` | Auth.js |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | OAuth |
| `OWNER_EMAIL` | Seeded owner; the only role not creatable in the UI |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `BACKUP_SHEET_ID` | Sheet mirror |
| `CRON_SECRET` | Authenticates cron routes |
| `EVENT_TIMEZONE` | `Europe/Paris` |

No secret has a default that works. A missing `GOOGLE_CLIENT_ID` must **fail to
start**, never silently disable authentication — v1 fell back to a fully public app
in that case, which is the wrong direction to fail in.

---

## Dates and time (NFR-12)

- Timestamps: `timestamptz`, stored UTC.
- Dates (expected return, planned shipping): `date`, interpreted in
  **Europe/Paris**.
- "Today" is computed **once per request on the server** from `EVENT_TIMEZONE` and
  passed down. Never read from the browser.

A volunteer whose phone is set to another timezone must not see a different overdue
list from the person standing next to them.

---

## Performance

The desk is the only latency-sensitive path; everything else can take a second.

| Concern | Approach |
|---|---|
| SID lookup | Indexed on `sid`. Single indexed read |
| Outstanding per person | `(personId, itemId)` index plus the O(1) counters on `CheckoutLine` — no aggregate over return history |
| Item search | Indexed on code and name; server-side, paged |
| Long lists | Virtualised; search before scroll |
| Dashboard | Cached briefly, revalidated on mutation. It is a summary, not a source of truth |
| Audit table | Paged, indexed on `at`, `actorUserId`, `action`, `subjectPersonSid`; GIN on `data` |

The counters described in [04](04-quantity-semantics.md) are the main performance
decision in the system: they turn every quantity question into a single-row read
instead of an aggregate, which is what makes the check-in screen usable on a phone.

---

## Observability

| Signal | Purpose |
|---|---|
| Error tracking | Server actions and client boundaries. Alerts to the owner |
| `GET /api/health` | Liveness plus database reachability |
| Reconciliation job | R1–R8 from [04](04-quantity-semantics.md#reconciliation); mismatches to the dashboard |
| Backup freshness | Last successful sync, surfaced on the dashboard |
| Audit log | Doubles as the usage record — no separate telemetry pipeline |

**No custom telemetry pipeline.** The reference architecture suggested one; in a
four-week build for a two-week event it would be effort spent on a dashboard nobody
reads. The audit log already answers who did what and how often.

**Never log personal data.** No phone numbers, no names in error payloads or
telemetry ([13](13-audit-and-privacy.md)). Log SIDs and entity ids.

---

## Deployment

- `main` deploys to production; every pull request gets a preview.
- Migrations run against the direct endpoint as a deploy step, and are
  **forward-only** during the event. A rollback that drops a column drops live event
  data with it.
- The audit table's grants (`INSERT`, `SELECT`, no `UPDATE`/`DELETE`) are applied by
  migration and verified after each deploy.
- Point-in-time recovery is enabled before go-live, not after.

> **Status, December 2026.** The event is over and the Vercel and Neon
> deployment has been retired, along with `vercel.json`, `.vercelignore` and the
> backup workflow. The app now runs locally only, against Postgres 17 in
> Docker. This section records how it was deployed during the event.
