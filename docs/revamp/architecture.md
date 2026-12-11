# Architecture Spine — PNY Inventory check-in/out revamp

> Written on 2026-08-23, before the code, for the revamp that rebuilt the app
> around events, boxes and bags. Status: final. Requirements are in
> [requirements.md](requirements.md); the binding rules are in
> [../invariants.md](../invariants.md).

## Design Paradigm

**Layered, one direction only.**

```
route / page  →  server action  →  service  →  data (Prisma)
```

- `src/app/**` — routes and server actions. Shape input, call one service, render.
- `src/lib/services/**` — the only place business rules, permissions, scoping and
  transactions live.
- `src/lib/**` — pure modules with no `db` import: dates, quantities, codes,
  capabilities, import planners.
- `prisma/` — schema and forward-only migrations.

The layering is not new; this spine keeps it because every rule below depends on
there being exactly one place a rule can live.

## Invariants & Rules

```mermaid
graph LR
  R["route / page"] --> A["server action"]
  A --> S["service"]
  S --> D["data · Prisma"]
  S --> P["pure lib"]
  A --> P
  R --> P
  D -.->|never| S
  S -.->|never| A
```

### AD-1 — The service layer is the only boundary `[ADOPTED]`

- **Binds:** all
- **Prevents:** a route or component enforcing a rule the service does not, so the
  rule holds on one path and not another.
- **Rule:** every permission, gender scope and business check runs in the service.
  Middleware checks authentication only. Hiding a control is presentation, never
  enforcement. No client component imports a runtime value from a service.

### AD-2 — One quantity view

- **Binds:** FR-35, FR-38, FR-39, NFR-1
- **Prevents:** two components deriving "what does this person still hold" from
  different arithmetic.
- **Rule:** `out = qty − returnedQty` is the only view. `available = totalQty −
  out − damagedQty − lostQty`. `pendingReturnedQty` and every "awaiting" concept
  are gone. There is no third counter and no per-box or per-bag quantity view —
  a box's contents are provenance and a bag's are organisation, never arithmetic.

### AD-3 — Stock commits at confirmation `[ADOPTED]`

- **Binds:** FR-32, NFR-1
- **Prevents:** a second desk promising the last unit while the first volunteer
  walks to fetch it.
- **Rule:** confirming the collection commits the stock. Handover changes no
  quantity. Cancelling releases it.

### AD-4 — Item availability is read under a lock, ordered by id `[ADOPTED]`

- **Binds:** FR-32, NFR-1
- **Prevents:** two desks overselling the last unit; deadlock between concurrent
  transactions.
- **Rule:** `lockItems(tx, itemIds)` before reading availability, always ordered
  by item id. Client-side caps are convenience; the server re-checks under the
  lock. All-or-nothing: one short line fails the whole transaction.

### AD-5 — A box is collectable exactly once

- **Binds:** FR-11, NFR-1
- **Prevents:** two desks recording the same physical box as handed over, so one
  person leaves with nothing while the app says they have it.
- **Rule:** in the same transaction that locks items, lock the box rows
  `FOR UPDATE` ordered by box id, re-read their collection state, and refuse a
  second attempt with a message naming who holds it and when. A `UNIQUE(boxId)`
  constraint on the collection row is the database backstop — the lock exists for
  the error message, the constraint for the guarantee. **Bags are not collectable
  and take no part in this** (AD-19).

### AD-6 — One transaction per owner, grouped by one handover

- **Binds:** FR-29, FR-37
- **Prevents:** a loan attaching to the person who carried it rather than the
  person who owes it, which would make the overdue list chase the wrong people.
- **Rule:** collecting on behalf of others creates **one `CheckoutTransaction`
  per owner**, all created atomically in one handover, sharing a handover id and
  a single pick-list. `CheckoutLine.personId` continues to equal
  `CheckoutTransaction.personId` (reconciliation R7 stands unchanged). The
  collector is recorded on the handover, never on the line.

### AD-7 — Boxes expand at check-out, and never afterwards

- **Binds:** FR-9, FR-24, FR-26, FR-36
- **Prevents:** returns and availability having to understand boxes, and a box's
  later edit silently rewriting a loan already handed over.
- **Rule:** at confirmation a box's contents are copied into `CheckoutLine` rows.
  From that instant the loan is lines, not boxes. Editing a box afterwards has no
  effect on issued loans. Partial returns operate on lines, never on boxes.
  Costumes are allocated per item and become lines directly, with no container
  step at all.

### AD-8 — A plan reserves nothing

- **Binds:** FR-13..FR-23
- **Prevents:** allocation or packing quietly consuming stock, so availability
  stops meaning what is on the shelf.
- **Rule:** allocating items to a box, allocating costumes to a person, and
  packing a box, all take no row lock, consult no availability, and move no
  stock. A packed box is lendable until it is collected. `plannedQty` and
  `packedQty` are records of intent and of physical work; neither is a quantity
  view.

### AD-9 — The event date is the return date, and dates never filter

- **Binds:** FR-2, FR-3, FR-25, FR-31, FR-39
- **Prevents:** an entitlement disappearing because somebody collected early, and
  two places disagreeing about when something is due.
- **Rule:** an event carries one date. It is the return deadline and the display
  order. Nothing filters a person's entitlements by date — every event's boxes
  and costumes are shown whenever a SID is looked up. The desk never chooses a
  date, and a collection may carry no event at all (AD-20).

### AD-10 — Boxes and bags are the storage story; items have no shelf location

- **Binds:** FR-30, FR-47, FR-28b
- **Prevents:** two orderings of the same list, and code half-migrated between
  shelf order and container order.
- **Rule:** `rack` / `rowLetter` / `box`, the composed location label and every
  location-ordered list are removed. Props are found by their box; costumes by
  the bag or bags holding them (AD-19). Pick-lists show box labels and, for
  costumes, which bag to open. Nothing reintroduces a per-item shelf location, a
  note field standing in for one, or a walking order.

### AD-11 — Schema is free until real data lands, additive-only after

- **Binds:** all schema work, NFR-8
- **Prevents:** an irreversible change taking real event data with it — and,
  equally, months of defensive nullable columns protecting data that is not real.
- **Rule:** every transaction, return and audit row in production today is test
  data, so **until the first genuine collection there is no forward-only
  constraint**. Restructure properly: drop `pendingReturnedQty`, `category` and
  the location columns outright, make `Event` required on the tables that need
  it, remove the transit tables, and change the role enum cleanly. No
  nullable-then-backfill dance and no dead columns carried into the event.
  **The moment the first real collection is recorded, this inverts**: additive
  only, no drops, no `SET NOT NULL`, every migration rehearsed on a Neon branch
  cut from production. Reference data — the member directory and the item
  catalogue — is preserved or re-imported, never casually dropped.

### AD-12 — Delete before building

- **Binds:** FR-47..FR-51, delivery order
- **Prevents:** rewriting the same 35 files twice — once to restyle or restructure
  them, once to strip what they no longer need.
- **Rule:** with no real data to protect, the removals go **first**: transit,
  end-of-day, `category`, item location, and every audit write but
  `PHONE_REVEALED`. Each is one commit, each leaves the suite green, and each
  shrinks the surface the container work then lands on. The earlier concern about
  a window where nothing is findable does not apply — nothing findable is in use
  yet.

### AD-13 — Only a phone reveal is audited

- **Binds:** FR-40, FR-51, NFR-7
- **Prevents:** personal data accumulating in an append-only table that outlives
  the contact record it came from.
- **Rule:** `PHONE_REVEALED` is the only audited action. `auditedTransaction`
  stops requiring an audit payload. The append-only grant and triggers stay. No
  personal data beyond a SID may ever enter the log.

### AD-14 — Three roles, exhaustively mapped

- **Binds:** FR-43..FR-46
- **Prevents:** a capability existing that no role is declared to hold, or a
  scoped user seeing another gender's records.
- **Rule:** `FRONT_DESK` (gender-scoped), `ADMIN` (all but audit), `OWNER` (all).
  `LOGISTICS` and `EOD_CHECKER` are removed with the features they served;
  `VOLUNTEER` becomes `FRONT_DESK`. The capability→roles map stays exhaustive and
  typed, so an undeclared capability is a compile error rather than a runtime hole.

### AD-15 — Bulk change is plan-then-apply, and warnings never block

- **Binds:** FR-13..FR-19
- **Prevents:** a half-applied paste, and an over-allocation warning stopping an
  admin from saving a plan that is legitimate.
- **Rule:** parsing and planning are pure — sheet in, plan out, no `db`. Preview
  and apply run the same planner, so what is shown is what happens. Apply is one
  transaction and refuses if any row is in error. Structural problems are errors
  and block; judgement problems (over-allocation, reused label, differing lead)
  are warnings and never block. A paste never deletes what it does not mention
  and never invents an event.

### AD-16 — Idempotency is minted when the form opens, and derived per owner

- **Binds:** FR-33, NFR-4
- **Prevents:** a retry on tent wifi issuing the same collection twice — and a
  multi-owner handover colliding with `CheckoutTransaction.requestId @unique`,
  which one key shared across fifty transactions would do immediately.
- **Rule:** the desk mints one handover key when the form opens, never at submit.
  Each transaction in the handover gets its **own** `requestId`, derived
  deterministically from `(handoverKey, ownerPersonId)` — a UUIDv5, not a random
  one. The existing unique constraint is therefore untouched and still does the
  work: a replay derives the same ids, collides, and returns the original
  handover instead of issuing again.

### AD-17 — Who owes what

- **Binds:** FR-5, FR-11b, FR-27, FR-29
- **Prevents:** two builders splitting a handover differently — one charging a
  group's props to the lead, another to its members; one attaching an extra item
  to the collector, another to whoever was first in the list.
- **Rule:** a **box** is charged to the person it is allocated to — the **lead** —
  because a group is not a person and cannot owe anything. An **allocated costume**
  is charged to the **person it was allocated to**, whoever physically carries it
  away. **Extra items** are charged to the **person the desk looked up**.

### AD-18 — Collection is terminal for that box

- **Binds:** FR-11, FR-35
- **Prevents:** a returned box being handed out a second time under the same
  label, so two people are recorded holding Box #12 across one event.
- **Rule:** a box is collected once and stays collected. Returning its contents
  settles the **lines**, never the box — there is no "uncollected" state to go
  back to. A box needed again for a later event is a different box: boxes are
  scoped to one event (AD-9), and a label may repeat across events but never
  within one.

### AD-19 — A bag is storage, and owns nothing

- **Binds:** FR-11a..FR-11e, FR-28b
- **Prevents:** a builder treating a bag as a second kind of collectable
  container — giving it an owner, an event, a packing step or a collected state,
  none of which it has.
- **Rule:** a bag holds quantities of costumes and **belongs to nobody**. It is
  never collected, never charged, never packed and never locked. **Inventory is
  tracked on the item id, never on the bag**, and one costume id may sit in
  several bags at once; bag quantities describe how the store is arranged, not
  how much exists. The bag's only job at the desk is to answer "where do I find
  this costume". Bag labels are bare alphanumerics, unique on their own.

### AD-20 — Event is optional on a collection

- **Binds:** FR-28a, FR-3, FR-31
- **Prevents:** the desk refusing, or silently mis-attributing, a request made
  outside Procession Day and Parade Day — which is an ordinary case, not an edge.
- **Rule:** a collection may carry no event. Lines taken without one have no
  event return date and never appear in an event's overdue list. Nothing in the
  desk flow requires an event to be chosen, and no query assumes one exists.

### AD-21 — Each item world keeps its own identifier

- **Binds:** FR-11f, FR-11g
- **Prevents:** a migration renaming a real, in-use prop catalogue, and an
  importer that must translate costume ids before it can validate them.
- **Rule:** `Item.code` holds whatever that item's own world calls it. **Props
  keep `P-nnn`** — that catalogue is real and in production. **Costumes use the
  team's id** (`1A1`, `5A2`). One column, two conventions, no mapping table and
  no translation layer. The generator that mints `P-nnn` stays for props; no
  generator is needed for costumes, whose ids arrive with the data.

### AD-22 — Stock has no status; everything catalogued is available

- **Binds:** FR-11h, AD-2
- **Prevents:** a second availability concept — "in the catalogue but not
  really here" — that every query would then have to remember.
- **Rule:** *(reversed by the owner after the live sheet raised it.)* Everything
  in the catalogue is physically present by the event. There is no ordered,
  pending or expected state, and nothing tracks arrival. `available =
  totalQty − out − damagedQty − lostQty` and nothing else qualifies it. The
  source sheet's `Ordered` marking is not imported.

### AD-23 — There is no location of any kind

- **Binds:** FR-11i, FR-47
- **Prevents:** location creeping back in under a new name — a holding venue,
  an origin, a site — after the per-item shelf position was removed.
- **Rule:** *(reversed by the owner after the live sheet raised it.)* **All
  stock is in Paris.** Nothing stores where an item is: not a shelf position,
  not a holding venue, not an origin. `Item.origin` and the `Location` enum are
  removed with the rest. Props are found by their box, costumes by their bag,
  and that is the whole of it.

### AD-24 — One costume per person per event

- **Binds:** FR-11j, FR-25
- **Prevents:** the desk having to reconcile several competing costume rows for
  one person on one day, and an import silently adding a second where a
  correction was meant.
- **Rule:** a costume allocation is `(event, person, costume item)` and a person
  has **at most one for a given event** — enforced by a unique key on
  `(eventId, personId)`, not by convention. Re-importing a person with a
  different costume for the same event **replaces** their allocation rather than
  adding to it. This bounds the allocation, never the collection: the same
  person may take out as many extra costumes and props as they ask for (FR-27).

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Naming | `out` is the only quantity word. Never `onLoan`, `stillOwed`, `awaitingEod`, `outstanding`, `pending`, `remaining`. Containers are `Box` / `Bag`, labelled as the team says them: `Box #12`, `Bag #16B` |
| Entities | `Event`, `Box`, `BoxItem`, `Bag`, `BagItem`, `CostumeAllocation`, `Handover`. There is no unified `Container` type — a box and a bag share no behaviour worth abstracting. Groups and people keep their names; "people in directory" is renamed **member directory** in UI copy only |
| Ids and codes | Items by the team's own `code` (`1A1`, `5A2`), people by `sid`, boxes by `(eventId, label)`, bags by `label` alone. Never expose a cuid to a user or a spreadsheet |
| Dates | `timestamptz` for instants, `date` for calendar dates, Europe/Paris everywhere. `toDbDate` for a `date` column; `startOfDayInParis` / `endOfDayInParis` for a `timestamptz`. Never construct a Date from a bare `YYYY-MM-DDT00:00:00` string — with no offset it parses in the server's zone, which is neither Paris nor UTC reliably |
| Errors | Services return `{ ok: true, data }` or `{ ok: false, code, message }`. A message names the item and the real figure, never "insufficient stock" alone |
| Validation | Zod at every server boundary, before anything else runs |
| Mutation | Every write goes through one transaction in a service. State transitions re-read state inside the transaction; matching on an id alone is not enough |
| UI | Mobile-first, tap targets ≥ 44px, colour never the sole carrier of meaning, a visible blocking error disables the primary action, offline is a persistent banner and never a toast |

## Stack

Reality-checked against `package.json`, not recalled.

| Name | Version |
| --- | --- |
| Node | `>=22` (engines) |
| Next.js | 15.5.23 |
| React | 19.1.0 |
| TypeScript | ^5, strict + `noUncheckedIndexedAccess` |
| Prisma + `@prisma/adapter-pg` | ^7.9.1 |
| pg | ^8.23.0 |
| PostgreSQL | Neon, `eu-central-1` |
| Auth.js | ^5.0.0-beta.32, database sessions |
| Zod | ^4.4.3 |
| Tailwind CSS | ^4, CSS-first, no config file |
| Vitest | ^4.1.10 |
| exceljs | ^4.4.0 |
| Vercel | functions pinned to `fra1` |

## Structural Seed

Core entities and how they relate. Attributes appear only where they are not
themselves an AD.

```mermaid
erDiagram
  Event          ||--o{ Box               : "scopes"
  Event          ||--o{ Group             : "scopes"
  Event          ||--o{ CostumeAllocation : "scopes"
  Group          ||--o| Box               : "props for"
  Person         ||--o{ Box               : "allocated, as lead"
  Person         ||--o| Group             : "leads"
  Box            ||--o{ BoxItem           : "holds"
  Item           ||--o{ BoxItem           : "planned in"
  Bag            ||--o{ BagItem           : "stores"
  Item           ||--o{ BagItem           : "found in"
  Person         ||--o{ CostumeAllocation : "is due"
  Item           ||--o{ CostumeAllocation : "allocated as"
  Handover       ||--|{ CheckoutTransaction : "groups"
  Person         ||--o{ CheckoutTransaction : "owes"
  Person         ||--o{ Handover          : "collected by"
  CheckoutTransaction ||--|{ CheckoutLine : "has"
  Item           ||--o{ CheckoutLine      : "issued as"
  Box            ||--o| CheckoutTransaction : "collected once in"
```

Collection, as one transaction:

```mermaid
sequenceDiagram
  participant D as Desk
  participant S as Service
  participant DB as Postgres
  D->>S: confirm(sid, boxIds[], costumeAllocIds[], extraItems[], requestId)
  S->>DB: BEGIN
  S->>DB: lock Items FOR UPDATE (ordered by id)
  S->>DB: lock Boxes FOR UPDATE (ordered by id)
  S->>S: re-read box state — refuse if already collected
  S->>S: expand boxes to lines; costumes and extras are lines already
  S->>DB: availability per item — all-or-nothing
  S->>DB: insert Handover + one Transaction per owner + lines
  S->>DB: COMMIT
  S-->>D: pick-list — box labels, then costumes with their bag
```

```text
src/
  app/(app)/desk/        # check-out, check-in — the two screens that matter
  app/(app)/admin/       # events, boxes, bags, allocations, bulk paste, packing
  lib/services/          # the boundary: events, boxes, bags, checkout, checkin
  lib/import/            # pure planners — sheet in, plan out
  lib/                   # quantities, dates, capabilities, codes — no db import
prisma/migrations/       # forward-only
```

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| Events | `lib/services/events.ts` | AD-9, AD-11 |
| Boxes and contents | `lib/services/boxes.ts` | AD-5, AD-7, AD-8, AD-18 |
| Bags and costume lookup | `lib/services/bags.ts` | AD-19, AD-10 |
| Costume allocation | `lib/services/allocations.ts` | AD-8, AD-17 |
| Bulk paste | `lib/import/*`, `lib/services/import.ts` | AD-15 |
| Packing (boxes only) | `lib/services/boxes.ts` | AD-8, AD-19 |
| Check-out | `lib/services/checkout.ts` | AD-3, AD-4, AD-5, AD-6, AD-7, AD-16 |
| Check-in | `lib/services/checkin.ts` | AD-2, AD-7 |
| Returns and chasing | `lib/services/returns-due.ts` | AD-2, AD-9 |
| Phone reveal | `lib/services/people.ts` | AD-13 |
| Access control | `lib/capabilities.ts` | AD-1, AD-14 |
| Removals | across `src/` | AD-10, AD-11, AD-12, AD-13, AD-14 |

## Deferred

| Deferred | Why it can wait |
| --- | --- |
| Dropping retired columns (`pendingReturnedQty`, `category`, `rack`/`rowLetter`/`box`, transit tables) | Irreversible. Code stops reading them now; they go after 5 Sep (AD-11) |
| Client-side caching strategy | The Frankfurt move made queries ~2ms. Measure before adding staleness to numbers that must be right |
| Label printing for boxes and bags | Not needed to run the desk |
| A visual box or allocation editor | Paste is the editor (AD-15); a wrong line is fixed in the basket at the desk |
| Reconciling bag quantities against item stock | Bags are organisational (AD-19). Inventory is the item id; bag counts are not a second ledger to keep true |
| Sections | Real in the process, deliberately unmodelled |
| Sizing for more than 2–4 concurrent desks | PRD OQ-5. The locking design does not change; only the connection pool would |
