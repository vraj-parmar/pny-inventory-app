# PNY Inventory App

Logistics for the **Paris Community Festival** — tracking props and costumes across four
countries, and running the collection desk in the Paris tent.

> **Status: specification complete, implementation not started.**
> The [`docs/`](docs/) tree fully specifies the system. Build order is in
> [docs/19-delivery-plan.md](docs/19-delivery-plan.md).

---

## What it does

Two products, one backend, mobile-first:

**Event-day inventory management** — a volunteer at a desk checks props and costumes
out to individuals against their SID, and takes them back in. Handles partial
returns, returns on behalf of someone else, damage and loss, end-of-day verification,
and chasing whoever has not brought things back. One day of the event (**PNY**) has
~100 groups collecting at once via group leads, pre-planned in advance.

**International inventory tracking** — stock moving from India, the US and
London to Paris, ending in a receiving step that counts what arrived and gives every
item a rack, row and box in the tent.

Plus role- and gender-scoped access, an owner-only audit log, a dashboard, and a
scheduled spreadsheet backup the desk can run from if the app is unavailable.

---

## Start here

| You are | Read |
|---|---|
| New to the project | [docs/01-overview.md](docs/01-overview.md) |
| About to write code | [docs/README.md](docs/README.md), then [docs/invariants.md](docs/invariants.md) |
| Touching quantities | [docs/04-quantity-semantics.md](docs/04-quantity-semantics.md) — **required** |
| Setting it up | [docs/18-operations-runbook.md](docs/18-operations-runbook.md) |
| Preparing import files | [docs/18-operations-runbook.md](docs/18-operations-runbook.md#part-1--import-file-specifications) |

---

## Stack

Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind CSS ·
PostgreSQL (Neon) · Prisma · Auth.js with Google · Vercel

Details and rationale in [docs/16-architecture.md](docs/16-architecture.md).

---

## Getting started

Not yet runnable — implementation begins with week 1 of the delivery plan. Once
scaffolded:

```bash
npm install
cp .env.example .env.local     # see docs/16-architecture.md for variables
npx prisma migrate dev
npm run seed                   # sample directory + catalogue
npm run dev
```

Setup of Neon, Vercel, Google OAuth and the backup Sheet is in
[docs/18-operations-runbook.md](docs/18-operations-runbook.md#part-2--setup).

---

## Relationship to v1

A working v1 runs the event today: `../v1-app`, a React SPA on Cloudflare backed by
a Google Sheet and Apps Script. It stays live until this replaces it. Nothing is
migrated programmatically — the directory and catalogue are supplied as import files.

v1's `docs/invariants.md` documents a series of correctness bugs caused by using a spreadsheet
as a database. **Making those bug classes structurally impossible is this project's
main engineering goal**, and most design decisions here cite the specific v1 failure
they answer. See the decision log in
[docs/19-delivery-plan.md](docs/19-delivery-plan.md#decision-log).

---

## Timeline

Four weeks from 2026-08-09. Priority order if anything slips:

```
check-out → check-in → EoD → overdue → everything else
```

The desk cannot open without the first three.
