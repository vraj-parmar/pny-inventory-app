# PNY Inventory

The props and costumes desk for the **Paris Community Festival**: a mobile-first
web app that volunteers used in an outdoor tent to check props and costumes
out and back in for **around 1,000 people a day** across the two main event
days, Procession Day and Parade Day (September 2026). Many of those
collected for friends and family too, so more people than that wore what the
desk handed out. Built in four weeks to replace a spreadsheet-backed v1
whose bugs shaped every design decision below.

![CI](https://github.com/vraj-parmar/pny-inventory-app/actions/workflows/ci.yml/badge.svg)

<p>
  <img src="docs/screenshots/still-owed-desktop.png" width="520" alt="The still-owed list on a desktop: a box and a costume overdue for one person, with their number">
  <img src="docs/screenshots/person-phone.png" width="180" alt="A person at the desk on a phone: the number check, what they are due and what they still hold">
  <img src="docs/screenshots/end-of-day-phone.png" width="180" alt="End-of-day checks on a phone: returned lines counted back onto the shelf one by one">
</p>

<sub>Every person, SID and phone number shown is synthetic demo data.</sub>

---

## The problem

A volunteer at a desk has a person in front of them and a queue behind. They
need to know, in seconds: what this person is due to collect, what they still
hold, and whether what came back has been counted onto the shelf. Several
desks work at once, on phones, in daylight, on patchy connections.

v1 did this with a Google Sheet behind Apps Script. It worked until it
didn't: a return never recorded which loan it repaid, the server capped
returns per item instead of per person, and a stale formula mislabelled 76
rows. People were told they owed things they had already handed back.

Larger props were never lent at the desk: they were dropped off at the start
of each day and collected by hand at the end, so they needed no tracking in
the app.

## What it does

- **Desk:** type a SID; the app works out what that person is due and what
  they hold. Props travel in packed **boxes**, collected and returned box by
  box; costumes item by item.
- **Still owed:** who has not brought things back, grouped by how overdue,
  exportable to Excel (phone numbers only for the owner).
- **End-of-day checks:** every returned line is counted back onto the shelf
  before it counts as available again. All or nothing per line.
- **Packing, setup, people and access:** boxes and their counts, the
  catalogue, temporary IDs, roles and gender scope.
- **Audit log:** every change, written in the same transaction as the change.

## Architecture

```mermaid
flowchart LR
  phone["Phone or laptop<br/>(desk volunteer)"] --> mw["Next.js middleware<br/>session cookie only"]
  mw --> pages["Server components<br/>and server actions"]
  pages --> svc["Service layer<br/>Zod · capabilities · gender scope<br/>row locks · audit in transaction"]
  svc --> prisma["Prisma 7"]
  prisma --> pg[("PostgreSQL 17")]
  pages -. "client components<br/>(desk flows)" .-> phone
  auth["Auth.js<br/>Google, or dev sign-in locally"] --> pages
```

**The service layer is the security boundary.** Middleware only checks that a
session cookie exists; layouts hide what a role can't reach, but every
service call re-checks capability and scope on its own. Business rules live
only there.

## Key engineering decisions

Each answers a specific failure, in v1 or found during the build. The full
set, 25+ rules, is in [docs/invariants.md](docs/invariants.md).

| Decision | The failure it prevents |
|---|---|
| **A return records which check-out it repays** (`ReturnAllocation` rows, FIFO by due date, written at the moment of return) | v1 guessed at read time which loan a return paid off, so people stayed "overdue" after returning |
| **Exactly three quantity views** (on loan, awaiting end-of-day, still owed); gross is never shown | v1's return list showed "ever taken out" and told people they owed items already handed back |
| **The check-in cap is per person and item, enforced on the server** as well as the client | v1's server capped per item, letting someone return more than they had |
| **Lock the row being transitioned, then re-read it, inside the transaction**; locks always in id order | During the build, two stale screens verified the same return and invented stock (`verified: 4, pending: -2`) |
| **Statuses are database enums, not strings** | v1's string statuses drifted into variants that comparisons silently missed |

Two desk bugs found after the event, by the new end-to-end tests, are fixed
and tested: the losing desk in a "two desks, one box" race is now told the
box went (not that stock ran out), and confirming no longer bounces the
volunteer onto a "resume" screen.

## Testing

- **524 integration and unit tests** (Vitest) against a real Postgres 17, not
  mocks, including concurrent "two desks" races on collect, return and
  end-of-day.
- **7 end-to-end tests** (Playwright) through the real screens: check-out,
  check-in, end-of-day verification, the still-owed list, gender scope, and
  two browser contexts racing for one box.
- **CI** on every push: lint, typecheck, the test suite and a production
  build, plus the end-to-end suite, each with its own Postgres service.

## A re-skin, kept private

The app has also been re-skinned in the shared design system of the
organisation's other apps: their frame, navigation and tokens, with the
desk's own rules kept, such as 44 px tap targets, a light, high-contrast
palette for daylight, and stronger contrast than the shared defaults. That
version depends on a private package that only the organisation can
install, so it lives in a private repository; this public version keeps the
original look and stays runnable by anyone.

## Run it locally (about five minutes)

Needs Node 22+ and Docker.

```bash
git clone https://github.com/vraj-parmar/pny-inventory-app.git
cd pny-inventory-app
npm ci
cp .env.example .env
sed -i.bak "s|^AUTH_SECRET=\"\"|AUTH_SECRET=\"$(openssl rand -base64 32)\"|" .env
npm run db:up
npm run db:demo
npm run dev
```

Open <http://localhost:3000>, choose a demo account under **Development
sign-in**, and type a demo SID from **99001** to **99008** at the desk. Every
person, phone number and account is synthetic.

```bash
npm test          # integration and unit tests (needs the Docker database)
npm run test:e2e  # end-to-end tests (rebuilds a separate pny_e2e database)
```

## Repository layout

```
.config/    tool configuration that can live outside the root (Prisma)
.github/    CI: lint, typecheck, tests, build and end-to-end on every push
docker/     local Postgres 17: compose.yaml and its init script
docs/       invariants, design, retrospective, and the original specification
prisma/     schema, migrations, seed scripts and the demo catalogue
src/        the app: routes (app/), components, and lib/ (services and rules)
tests/      integration tests (real Postgres) and end-to-end tests (Playwright),
            with their runners' configs; unit tests sit beside the code in src/
```

The files left at the root are the ones their tools only read from there:
`package.json` and its lockfile, the Next.js, TypeScript, PostCSS (Tailwind)
and ESLint configs, `.gitignore`, and `.env.example`, which is copied to the
`.env` that Next.js and Prisma load.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript (strict) · Tailwind CSS 4 ·
PostgreSQL 17 · Prisma 7 · Auth.js 5 · Zod · Vitest · Playwright ·
GitHub Actions. During the event it ran on Vercel and Neon; it now runs
locally only.

## Documentation

- [docs/invariants.md](docs/invariants.md): the rules, and the bug behind each
- [docs/README.md](docs/README.md): the specification, and what was actually built
- [docs/retrospective.md](docs/retrospective.md): what worked, what broke, what I'd change

## Licence

All rights reserved. The code is published so it can be read and reviewed;
it is not licensed for reuse.
