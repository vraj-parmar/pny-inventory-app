# 15 — API Operations

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: transit, reconciliation and backup operations. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Every server operation in the app. Each maps to exactly one capability from the
matrix in [12-access-control.md](12-access-control.md) — **no blank cells**, no
operation without a capability.

Implemented as Next.js **server actions** for anything driven by a form or a button,
and **route handlers** only where an external caller needs them (cron, file
downloads, health checks).

---

## Conventions

Every operation, without exception:

1. **Loads the session user from the database.** Role, scope and user id are never
   taken from the client.
2. **Asserts its capability**, and for scoped operations loads the subject person
   from the database and asserts their gender is in scope.
3. **Validates input with Zod** before anything else runs.
4. **Runs mutations in a transaction**, with row locks on contended `Item` rows taken
   in a consistent order.
5. **Writes its audit row in that same transaction** (NFR-07).
6. **Returns a discriminated result** — `{ ok: true, data }` or
   `{ ok: false, code, message }` — never a thrown string. The desk needs actionable
   errors, not stack traces.

**Idempotency.** Operations that create a transaction take a client-generated
`requestId` (uuid v4) enforced by a unique constraint; a repeat returns the original
result. Single-row state transitions need no key — the state guard already makes a
repeat a no-op, which is what idempotency means there.

**Scoped?** in the tables below means the operation additionally checks the subject
person's gender against the caller's scope.

---

## Authentication

| Operation | Capability | Audit |
|---|---|---|
| `signIn` (Auth.js callback) | — | `AUTH_SIGN_IN`, or `AUTH_SIGN_IN_DENIED` for an email not on the allowlist |
| `signOut` | authenticated | `AUTH_SIGN_OUT` |
| `getSession` | authenticated | — |

Sign-in succeeds only against an **active** `User` row. Sessions are database-backed
so deactivation takes effect on the next request.

---

## People

| Operation | Capability | Scoped | Input | Effect | Audit |
|---|---|---|:---:|---|---|
| `person.lookup` | `person.lookup` | ✓ | `sid` | Returns SID, name, `hasPhone` **boolean**, outstanding count | `PERSON_LOOKUP` / `PERSON_LOOKUP_NOT_FOUND` / `PERSON_LOOKUP_OUT_OF_SCOPE` |
| `person.search` | `person.lookup` | ✓ | query, mode (`sid` \| `name` \| `item`) | Person list with outstanding items — for on-behalf returns (FR-38) | `PERSON_LOOKUP` |
| `person.revealPhone` | `person.revealPhone` | ✓ | `sid`, context | Returns the number | **`PHONE_REVEALED`, written before the number is returned** |
| `person.setPhone` | `person.updatePhone` | ✓ | `sid`, country, national number | Stores E.164 | `PHONE_ADDED` / `PHONE_UPDATED` with before and after |

`person.lookup` **never returns a phone number** — only `hasPhone`
([13](13-audit-and-privacy.md)). Out-of-scope and not-found return the identical
response shape.

---

## Check-out

| Operation | Capability | Scoped | Input | Effect | Audit |
|---|---|---|:---:|---|---|
| `checkout.begin` | `desk.checkout` | ✓ | `sid` | No write. Marks the start of a desk interaction | `CHECKOUT_STARTED` |
| `checkout.abandon` | `desk.checkout` | ✓ | — | No write | `CHECKOUT_ABANDONED` |
| `checkout.availability` | `item.view` | — | item ids | Live availability | — |
| `checkout.confirm` | `desk.checkout` | ✓ | `requestId`, `personId`, lines (item, qty, returnDate), `groupId?` | Locks items, re-checks availability, creates transaction `AWAITING_HANDOVER` + lines. **Commits stock** | `CHECKOUT_CONFIRMED` |
| `checkout.complete` | `desk.checkout` | ✓ | transaction id | `AWAITING_HANDOVER` → `COMPLETED` | `CHECKOUT_COMPLETED` |
| `checkout.cancel` | `desk.checkout` | ✓ | transaction id, reason | `AWAITING_HANDOVER` → `CANCELLED`, releases stock | `CHECKOUT_CANCELLED` |
| `checkout.pickList` | `desk.checkout` | ✓ | transaction id | Lines sorted rack → row → box, with tick state | — |

`checkout.confirm` is **all-or-nothing**. One unavailable line fails the whole
transaction, naming the item and its true availability. A partial write would leave
the volunteer holding a pick-list that does not match what was reserved.

---

## Check-in

| Operation | Capability | Scoped | Input | Effect | Audit |
|---|---|---|:---:|---|---|
| `checkin.begin` | `desk.checkin` | ✓ | `sid` | No write | `RETURN_STARTED` |
| `checkin.abandon` | `desk.checkin` | ✓ | — | No write | `RETURN_ABANDONED` |
| `checkin.outstanding` | `desk.checkin` | ✓ | `personId` | Items with **still owed**, due dates, awaiting-check quantities | — |
| `checkin.submit` | `desk.checkin` | ✓ | `requestId`, `personId`, `returnedByPersonId?`, lines (item, condition, qty, note) | Validates against `stillOwed`; creates transaction `AWAITING_DROPOFF`, return lines, **`ReturnAllocation` rows by FIFO**; updates counters | `RETURN_SUBMITTED`, plus `RETURN_ON_BEHALF` detail when `returnedByPersonId` is set |
| `checkin.complete` | `desk.checkin` | ✓ | transaction id | `AWAITING_DROPOFF` → `COMPLETED` | `RETURN_COMPLETED` |
| `checkin.cancel` | `desk.checkin` | ✓ | transaction id, reason | Reverses allocations, reopens the loan | `RETURN_CANCELLED` |
| `checkin.dropOffList` | `desk.checkin` | ✓ | transaction id | Destinations sorted rack → row → box | — |

`checkin.submit` caps every line at `stillOwed(person, item)` — never the item total
([04](04-quantity-semantics.md)). `DAMAGED` and `LOST` lines are created already
`VERIFIED` and update the item's counters.

---

## End-of-day checks

| Operation | Capability | Scoped | Input | Effect | Audit |
|---|---|---|:---:|---|---|
| `eod.queue` | `eod.verify` | ✓ | date range | `AWAITING_EOD` lines grouped by location, with returned-today and total-on-record | — |
| `eod.verify` | `eod.verify` | ✓ | return line id | **Re-reads and refuses anything not `AWAITING_EOD`.** Moves pending → verified | `EOD_VERIFIED` |
| `eod.fail` | `eod.verify` | ✓ | return line id, reason code, note | Same guard. Sets `FAILED`, sets `reversedAt` on every allocation, reopens the loan | `EOD_FAILED` |

Both transitions re-read state inside the transaction. A stale screen gets a refusal
naming who already decided it and when. See
[05](05-state-machines.md#why-the-guard-is-not-optional).

---

## Returns due

| Operation | Capability | Scoped | Input | Effect |
|---|---|---|:---:|---|
| `returns.overdue` | `overdue.view` | ✓ | filters | Overdue and due-today, by **still owed** |
| `returns.upcoming` | `overdue.view` | ✓ | filters | Tomorrow and later |
| `returns.export` | `overdue.export` | ✓ | filters | XLSX. **No phone numbers** |

---

## Inventory

| Operation | Capability | Scoped | Input | Effect | Audit |
|---|---|---|:---:|---|---|
| `item.list` | `item.view` | — | filters, search | Items with availability and location | — |
| `item.detail` | `item.view` | — | item id | Quantities, holders, transit position | — |
| `item.create` | `item.manage` | — | type, name, category, totalQty, origin | Allocates the next `P-`/`C-` sequence in-transaction | `ITEM_CREATED` |
| `item.update` | `item.manage` | — | item id, fields | | `ITEM_UPDATED` |
| `item.setLocation` | `item.manage` | — | item id, rack, row, box | | `ITEM_LOCATION_SET` |
| `item.adjustStock` | `item.adjustStock` | — | item id, field, delta, reason | Corrects `totalQty`, `damagedQty`, `lostQty` | `ITEM_STOCK_ADJUSTED` with before and after |

`item.adjustStock` is the **only** way to correct quantities after receiving, and a
reason is required. It exists precisely because receiving is terminal
([11](archive/11-flow-transit.md)).

---

## Groups

| Operation | Capability | Scoped | Input | Effect | Audit |
|---|---|---|:---:|---|---|
| `group.list` / `group.detail` | `group.manage` | ✓ | | | — |
| `group.create` | `group.manage` | ✓ | name, lead SID, gender | Lead must be in the directory | `GROUP_CREATED` |
| `group.update` | `group.manage` | ✓ | group id, fields | | `GROUP_UPDATED` |
| `group.setLead` | `group.manage` | ✓ | group id, SID | **Refused if the group has an outstanding loan**, naming the open transaction. Free to change while the group is still a plan | `GROUP_LEAD_CHANGED` |
| `group.setAllocations` | `group.manage` | ✓ | group id, lines | Plan only — reserves nothing | `GROUP_ALLOCATION_CHANGED` |
| `group.markPacked` | `group.manage` | ✓ | group id, packed quantities | | `GROUP_PACKED` |
| `group.forLead` | `group.checkout` | ✓ | SID | The lead's group and its planned lines — drives the PNY desk flow | — |
| `group.feasibility` | `group.manage` | — | | Planned totals vs stock. **Warning, not a block** | — |

---

## Transit

All require gender scope `BOTH` (FR-06).

| Operation | Capability | Input | Effect | Audit |
|---|---|---|---|---|
| `shipment.list` / `shipment.detail` | `transit.view` | filters | | — |
| `shipment.create` | `transit.manage` | reference, mode, leg, planned dates | | `SHIPMENT_CREATED` |
| `shipment.update` | `transit.manage` | id, fields | Planned dates freely editable | `SHIPMENT_UPDATED` |
| `shipment.setManifest` | `transit.manage` | id, lines | | `SHIPMENT_UPDATED` |
| `shipment.confirmDeparture` | `transit.manage` | id | `PLANNED` → `DEPARTED` | `SHIPMENT_DEPARTED` |
| `shipment.undoDeparture` | `transit.manage` | id | Refused if arrived | `SHIPMENT_DEPARTURE_UNDONE` |
| `shipment.confirmArrival` | `transit.manage` | id | `DEPARTED` → `ARRIVED` | `SHIPMENT_ARRIVED` |
| `shipment.undoArrival` | `transit.manage` | id | Refused if received | `SHIPMENT_ARRIVAL_UNDONE` |
| `receiving.recordLine` | `receiving.perform` | line id, receivedQty, note, rack/row/box | Note **required** when received ≠ expected | `SHIPMENT_DISCREPANCY_RECORDED` when they differ |
| `receiving.complete` | `receiving.perform` | shipment id | Requires every line counted. → `RECEIVED`, **terminal** | `SHIPMENT_RECEIVED` |

---

## Users

| Operation | Capability | Input | Effect | Audit |
|---|---|---|---|---|
| `user.list` | `user.manage` | | | — |
| `user.create` | `user.manage` | email, role, scope | Adds to the allowlist. Role must be **below** the caller's | `USER_CREATED` |
| `user.setRole` | `user.manage` | id, role | `ADMIN` changes require `user.manageAdmins` | `USER_ROLE_CHANGED` |
| `user.setScope` | `user.manage` | id, scope | | `USER_SCOPE_CHANGED` |
| `user.deactivate` | `user.manage` | id | Ends access on the next request | `USER_DEACTIVATED` |
| `user.setAuditor` | `user.grantAuditor` | id, boolean | **`OWNER` only** (FR-94) | `AUDITOR_GRANTED` / `AUDITOR_REVOKED` |

Every one of these refuses a caller acting on **themselves** for role, scope or
auditor changes.

---

## Data

| Operation | Capability | Input | Effect | Audit |
|---|---|---|---|---|
| `import.directory` | `import.run` | CSV/XLSX | Idempotent upsert by SID (FR-112) | `IMPORT_RUN` with counts |
| `import.catalogue` | `import.run` | CSV/XLSX | Idempotent upsert by item code | `IMPORT_RUN` with counts |
| `import.groupAllocations` | `import.run` | CSV/XLSX | Bulk group plans | `IMPORT_RUN` |
| `export.inventory` | `item.view` | filters | XLSX, no phone numbers | `EXPORT_GENERATED` |
| `export.damageLoss` | `export.damageLoss` | date range | XLSX (FR-42) | `EXPORT_GENERATED` |
| `export.contact` | `export.contact` | filters | XLSX **with phone numbers — owner only** | `EXPORT_GENERATED` |
| `contact.purge` | `contact.purge` | confirmation | **Owner only.** Deletes every `PersonContact` row. Loans, returns and audit entries are untouched. Not scheduled — manual only (Q-06) | `CONTACT_PURGED` with the row count |
| `backup.syncNow` | `backup.runNow` | — | Rewrites the Sheet mirror | `BACKUP_SYNCED` |
| `reconciliation.run` | `reconciliation.run` | — | Runs R1–R8. **Reports, never repairs** | `RECONCILIATION_RUN`, `RECONCILIATION_MISMATCH` |
| `settings.update` | `settings.manage` | key, value | Event dates, return instructions | `USER_ROLE_CHANGED`-style before/after in `data` |

---

## Audit

| Operation | Capability | Input | Effect | Audit |
|---|---|---|---|---|
| `audit.overview` | `audit.view` | date range | Counts by group, phone reveals, denials | `AUDIT_VIEWED` |
| `audit.search` | `audit.view` | filters, free text | Paged results | `AUDIT_SEARCHED` |
| `audit.export` | `audit.view` | filters | XLSX | `AUDIT_EXPORTED` |

Reading the audit log is itself audited. There is no unlogged path to it.

---

## Route handlers

| Route | Auth | Purpose |
|---|---|---|
| `GET /api/health` | none | Liveness and database reachability |
| `POST /api/cron/backup` | cron secret | 2-hourly Sheet mirror |
| `POST /api/cron/reconcile` | cron secret | Scheduled reconciliation |
| `GET /api/export/[type]` | session + capability | File download |
| `/api/auth/*` | — | Auth.js |

Cron routes authenticate with a shared secret and are rejected otherwise. They act as
a system actor in the audit log, with `actorUserId` null and a fixed `actorEmail`.

---

## Error codes

| Code | Meaning | Desk-facing message |
|---|---|---|
| `NOT_FOUND` | SID or entity absent, **or out of scope** | "Not found in your area" |
| `FORBIDDEN` | Capability missing | Generic refusal; audited |
| `INSUFFICIENT_STOCK` | Availability changed | Names the item and true figure |
| `EXCEEDS_OUTSTANDING` | Return larger than still owed | Names the true figure |
| `INVALID_STATE` | Guard refused a transition | Names the current state and who set it |
| `DUPLICATE_REQUEST` | `requestId` already used | Returns the original result, not an error |
| `VALIDATION_FAILED` | Zod rejected the input | Field-level messages |
| `CONFLICT` | Lock timeout or serialisation failure | "Someone else was editing this — try again" |

`NOT_FOUND` deliberately covers out-of-scope so the two are indistinguishable
([12](12-access-control.md)).
