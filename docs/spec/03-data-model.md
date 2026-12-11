# 03 — Data Model

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: transit tables and reconciliation. [README.md](../README.md#what-was-actually-built) lists what the app does now.

The schema is the primary defence against the correctness bugs that plagued v1. Read
[04-quantity-semantics.md](04-quantity-semantics.md) immediately after this — the two
documents only make sense together.

## Entity relationships

```mermaid
erDiagram
    User ||--o{ CheckoutTransaction : "performs"
    User ||--o{ ReturnTransaction : "performs"
    User ||--o{ AuditLog : "acts in"

    Person ||--|| PersonContact : "has"
    Person ||--o{ CheckoutTransaction : "borrows in"
    Person ||--o{ ReturnTransaction : "owes in"
    Person ||--o{ Group : "leads"

    CheckoutTransaction ||--|{ CheckoutLine : "contains"
    ReturnTransaction ||--|{ ReturnLine : "contains"

    CheckoutLine ||--o{ ReturnAllocation : "repaid by"
    ReturnLine ||--o{ ReturnAllocation : "allocates to"

    Item ||--o{ CheckoutLine : "lent as"
    Item ||--o{ ReturnLine : "returned as"
    Item ||--o{ GroupAllocation : "planned in"
    Item ||--o{ ShipmentLine : "shipped as"

    Group ||--|{ GroupAllocation : "plans"
    Shipment ||--|{ ShipmentLine : "carries"
```

The load-bearing relationship is **`ReturnAllocation`**. It is the row that says
*this return repays that specific check-out*. v1 had no equivalent and had to guess
at read time; every guess was a bug waiting to happen.

---

## People

### `Person` — the directory

Imported from the file you supply. Authoritative: an SID absent here **cannot
collect** (FR-11).

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | Internal PK |
| `sid` | text | **Unique.** The identifier stated at the desk |
| `firstName` | text | |
| `surname` | text | |
| `gender` | `Gender` | `GENTS` \| `LADIES`. Drives gender scoping (FR-05) |
| `isActive` | bool | Soft-disable without deleting; loans survive |
| `importedAt` | timestamptz | Set on each idempotent re-import |
| `createdAt` / `updatedAt` | timestamptz | |

Indexes: `sid` (unique), `(surname, firstName)` for name search, `gender`.

**No contact details live here.** That is the whole point of the next table.

### `PersonContact` — contact details, quarantined

| Column | Type | Notes |
|---|---|---|
| `personId` | cuid | **Unique** FK → `Person` |
| `phone` | text? | Stored **exactly as supplied** — not parsed or validated |
| `email` | text? | Optional; not currently used by any flow |
| `updatedAt` | timestamptz | |
| `updatedByUserId` | cuid? | Who last corrected it (FR-15) |

**Why a separate table (NFR-08).** Phone numbers must not be fetched by default
(FR-91). A separate table makes that a structural property rather than a discipline
problem: person queries physically cannot return a number because the column is not
on the row. The only read path is the audited `revealPhone` operation — see
[13-audit-and-privacy.md](13-audit-and-privacy.md).

A row exists for every person, with `phone` null when unknown. The desk uses
"is there a row with a non-null phone" — a boolean — to decide between "prompt for a
number" (FR-12) and "show number" (FR-14), without reading the number itself.

### `User` — staff

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `email` | text | **Unique.** Matched against the Google account at sign-in |
| `name`, `image` | text? | From Google |
| `role` | `Role` | `OWNER` \| `ADMIN` \| `LOGISTICS` \| `EOD_CHECKER` \| `VOLUNTEER` |
| `genderScope` | `GenderScope` | `GENTS` \| `LADIES` \| `BOTH` |
| `isAuditor` | bool | Grantable **only** by `OWNER` (FR-94) |
| `isActive` | bool | Deactivating ends access at the next request |
| `createdByUserId` | cuid? | Who added them |
| `createdAt` / `updatedAt` | timestamptz | |

The Auth.js adapter tables (`Account`, `Session`, `VerificationToken`) sit alongside.
**Database sessions, not JWT** — so deactivating a user takes effect immediately
rather than whenever a token happens to expire.

---

## Inventory

### `Item`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | Internal PK — all FKs point here |
| `code` | text | **Unique.** `P-000` / `C-000` (FR — see [identifiers](#identifiers)) |
| `type` | `ItemType` | `PROP` \| `COSTUME` |
| `seq` | int | Per-type sequence; **unique with `type`** |
| `name` | text | |
| `description` | text? | |
| `category` | text? | |
| `photoUrl` | text? | |
| `totalQty` | int | Units that exist |
| `rack` | int? | Location part 1 |
| `rowLetter` | text? | Location part 2 |
| `box` | int? | Location part 3 |
| `origin` | `Location` | Where it came from |
| `damagedQty` | int | Held out of circulation (A-05) |
| `lostQty` | int | Written off (A-04) |
| `isActive` | bool | |
| `createdAt` / `updatedAt` | timestamptz | |

Indexes: `code` (unique), `(type, seq)` (unique), `(rack, rowLetter, box)` for
location-sorted pick-lists, `name` for search.

**Location is three columns, never a string (D10).** The display form
`Rack 3 · Row B · Box 12` is composed in code, omitting blank parts. v1 read a
spreadsheet concatenation formula that went stale after a rename and confidently
displayed wrong locations for 76 rows. A missing column can now only ever drop a
part of the string — it can never lie.

**`totalQty` is never reduced by loss.** `lostQty` is a separate counter so the
original total stays auditable (A-04). The invariant is:

```
totalQty = available + onLoan + damagedQty + lostQty
```

This is checkable with a single query and belongs in the reconciliation job — see
[04](04-quantity-semantics.md#reconciliation).

---

## Check-out

### `CheckoutTransaction`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `requestId` | uuid | **Unique.** Client-generated idempotency key (NFR-06) |
| `personId` | cuid | Whose loan this is |
| `performedByUserId` | cuid | The signed-in volunteer — never a form field |
| `groupId` | cuid? | Set when this is a PNY group collection |
| `status` | `CheckoutStatus` | `AWAITING_HANDOVER` \| `COMPLETED` \| `CANCELLED` |
| `createdAt` / `completedAt` | timestamptz | |

**Why the two-phase status.** The brief's flow commits stock at confirmation
(step 10) but the volunteer only physically hands items over later (step 12). Stock
must be committed at *confirmation* — otherwise two desks could promise the same
last unit while someone walks to a rack. So `AWAITING_HANDOVER` already counts as on
loan; `COMPLETED` records that the handover actually happened; `CANCELLED` releases
the stock when the collection is abandoned mid-way (an item turns out not to be
there).

A transaction that is *never confirmed* — the volunteer walks away mid-form — writes
no row at all. That abandonment is captured as an audit event instead (FR-90), which
is the correct place for it: nothing was committed, so there is nothing to reverse.

### `CheckoutLine`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `transactionId` | cuid | FK |
| `personId` | cuid | **Denormalised** from the transaction — see below |
| `itemId` | cuid | FK |
| `qty` | int | Units taken. Immutable once written |
| `expectedReturnDate` | date | Defaults to today (FR-17, A-07) |
| `verifiedReturnedQty` | int | Repaid **and** EoD-verified |
| `pendingReturnedQty` | int | Repaid, awaiting EoD |
| `createdAt` | timestamptz | |

Indexes: `(personId, itemId)` — the hottest query in the app — plus
`expectedReturnDate` for the overdue list and `transactionId`.

**Two deliberate denormalisations, both with invariants:**

- `personId` duplicates the transaction's owner. "What does SID X still owe?" is the
  single most-run query, at the desk, on a phone, under time pressure. Paying a join
  for it on every check-in is not worth it. **Invariant:** `CheckoutLine.personId`
  always equals `CheckoutTransaction.personId`; the line is only ever written by the
  same service call that writes the header.
- `verifiedReturnedQty` and `pendingReturnedQty` are running totals of the
  allocations pointing at this line. They make every quantity an O(1) single-row
  read instead of an aggregate over the return history. **Invariant:** each equals
  the sum of its matching non-reversed `ReturnAllocation` rows. Both are only ever
  written inside the same transaction as the allocation, and the reconciliation
  query re-derives them from scratch to prove it.

---

## Check-in

### `ReturnTransaction`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `requestId` | uuid | **Unique.** Idempotency key |
| `personId` | cuid | **Whose loan is being settled** |
| `returnedByPersonId` | cuid? | **Who physically handed the items in** (FR-39) |
| `performedByUserId` | cuid | The signed-in volunteer |
| `status` | `ReturnStatus` | `AWAITING_DROPOFF` \| `COMPLETED` \| `CANCELLED` |
| `createdAt` / `completedAt` | timestamptz | |

`returnedByPersonId` is null for an ordinary return and set for an on-behalf one.
Keeping the two people in separate columns — rather than overloading one — is what
makes FR-39 answerable: *whose loan closed* and *who stood at the desk* are
genuinely different questions and both get asked.

### `ReturnLine`

**One line per (item, condition).** Returning 5 of an item where 3 are fine, 1 is
damaged and 1 is lost creates three lines, not one line with three counters.

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `returnTransactionId` | cuid | FK |
| `itemId` | cuid | FK |
| `condition` | `ReturnCondition` | `GOOD` \| `DAMAGED` \| `LOST` |
| `qty` | int | |
| `eodStatus` | `EodStatus` | `AWAITING_EOD` \| `VERIFIED` \| `FAILED` |
| `eodCheckedByUserId` | cuid? | |
| `eodCheckedAt` | timestamptz? | |
| `eodNote` | text? | Why a check failed |
| `note` | text? | Damage description |
| `createdAt` | timestamptz | |

**Why split by condition.** Only physically-returned good units can be counted on a
shelf, so only `GOOD` lines need an EoD check. `DAMAGED` and `LOST` lines are created
already `VERIFIED` (A-06) but still appear on the checker's list for awareness. When
a `GOOD` line fails its check, the reversal is unambiguous — it reverses that line
and nothing else. Had condition been three counters on one row, a failed check would
have had to reverse "part of" a line, which is exactly the kind of proportional
arithmetic that produces silent drift.

### `ReturnAllocation` — the link v1 never had

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `returnLineId` | cuid | FK |
| `checkoutLineId` | cuid | FK |
| `qty` | int | Units of this return applied to that check-out |
| `reversedAt` | timestamptz? | Set when a failed EoD check unwinds it |
| `reversedByUserId` | cuid? | |
| `createdAt` | timestamptz | |

Allocation happens **at the moment of return**, FIFO by the check-out line's
`expectedReturnDate` ascending, then `createdAt`. The rule and its worked examples
live in [04-quantity-semantics.md](04-quantity-semantics.md#fifo-allocation).

Reversal **sets `reversedAt`, never deletes**. A deleted row cannot be audited, and
"this return was recorded then unwound" is exactly the kind of event someone will
need to explain later.

---

## PNY groups

### `Group`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `name` | text | **Unique** |
| `leadPersonId` | cuid | The SID that collects and is responsible (FR-71, A-09) |
| `gender` | `Gender` | For scoping — a group is single-gender |
| `notes` | text? | |
| `isPacked` | bool | Physically packed ahead of the day (FR-77) |
| `createdAt` / `updatedAt` | timestamptz | |

### `GroupAllocation`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `groupId` | cuid | FK; **unique with `itemId`** |
| `itemId` | cuid | FK |
| `plannedQty` | int | What the group asked for |
| `packedQty` | int? | What was actually boxed ahead of time |
| `packedAt` | timestamptz? | |
| `packedByUserId` | cuid? | |

A group allocation is a **plan, not a loan.** It reserves nothing and moves no
stock. Only the check-out on the day creates `CheckoutLine` rows. This keeps
availability honest right up to the moment items leave the shelf, and lets the
planned list be edited freely (FR-73).

---

## Transit

### `Shipment`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `reference` | text | Human label — container number, van, "India air freight 2" |
| `mode` | `ShipmentMode` | `CONTAINER` \| `VEHICLE` \| `AIR` \| `HAND_CARRY` (FR-82) |
| `leg` | `ShipmentLeg` | `ARRIVE_LONDON` \| `LONDON_TO_PARIS` \| `ARRIVE_PARIS` \| `OUTBOUND_FROM_PARIS` |
| `origin` / `destination` | `Location` | |
| `plannedDepartureDate` | date? | |
| `plannedArrivalDate` | date? | |
| `departedAt` | timestamptz? | |
| `departedByUserId` | cuid? | Who confirmed (FR-83, FR-92) |
| `arrivedAt` | timestamptz? | |
| `arrivedByUserId` | cuid? | |
| `status` | `ShipmentStatus` | `PLANNED` \| `DEPARTED` \| `ARRIVED` \| `RECEIVED` |
| `notes` | text? | |

### `ShipmentLine`

| Column | Type | Notes |
|---|---|---|
| `id` | cuid | |
| `shipmentId` | cuid | FK |
| `itemId` | cuid | FK |
| `expectedQty` | int | What the manifest says |
| `receivedQty` | int? | What actually arrived (FR-84) |
| `receivedAt` | timestamptz? | |
| `receivedByUserId` | cuid? | |
| `discrepancyNote` | text? | Required when the two differ (FR-85) |

**Quantities, not booleans (D9).** v1 modelled transit as two booleans per item, so
an item was either fully shipped or not shipped — a split consignment could not be
represented at all. Here an item can be spread across any number of shipments and
the arithmetic still works.

---

## Audit

### `AuditLog`

| Column | Type | Notes |
|---|---|---|
| `id` | bigserial | Monotonic, so ordering never depends on clock skew |
| `at` | timestamptz | |
| `actorUserId` | text? | Null for scheduled jobs. **Not a foreign key** — see below |
| `actorEmail` | text? | **Snapshot** — survives the user being deleted |
| `action` | `AuditAction` | See [13](13-audit-and-privacy.md) for the taxonomy |
| `entityType` | text? | e.g. `CheckoutTransaction` |
| `entityId` | text? | |
| `subjectPersonSid` | text? | **Snapshot** of the SID the action concerned |
| `outcome` | `AuditOutcome` | `SUCCESS` \| `FAILURE` \| `DENIED` |
| `summary` | text | One human-readable line |
| `data` | jsonb? | Before/after or action-specific detail |
| `requestId` | uuid? | Correlates with the transaction it accompanied |
| `ip` / `userAgent` | text? | |

Indexes: `at`, `actorUserId`, `action`, `subjectPersonSid`, and a GIN index on `data`
for search (FR-95).

**Append-only.** The application's database role holds `INSERT` and `SELECT` on this
table and nothing else — no `UPDATE`, no `DELETE`. This is a grant, not a convention,
so a bug or a careless migration cannot quietly rewrite history.

Actor email and subject SID are **denormalised snapshots** rather than foreign keys.
An audit entry has to stay readable after the row it referred to is gone; a dangling
FK would make the log lie by omission.

### `AppSetting`

Small key/value store: event dates, the general return instructions, feature flags.
Avoids redeploying to change a date.

---

## Identifiers

| Identifier | Shape | Generated | Notes |
|---|---|---|---|
| Internal PKs | cuid | Application | Never shown to users |
| Item code | `P-000` / `C-000` | Per-type sequence | The printed, spoken, typed ID (D11) |
| SID | supplied | External | Never generated here |
| `requestId` | uuid v4 | Client, per submit | Idempotency (NFR-06) |

**Why item code is not the primary key.** It is a human identifier, and human
identifiers get corrected — a mislabelled costume, a duplicated index. With a
separate internal PK, fixing a code is a one-row update. Had `code` been the PK, it
would be a cascading rewrite across every loan and shipment that referenced it.

The sequence is allocated per type inside the creating transaction, so `P-` and `C-`
numbering never collide and concurrent creates cannot produce a duplicate.

---

## Enums

| Enum | Values |
|---|---|
| `Role` | `OWNER`, `ADMIN`, `LOGISTICS`, `EOD_CHECKER`, `VOLUNTEER` |
| `GenderScope` | `GENTS`, `LADIES`, `BOTH` |
| `Gender` | `GENTS`, `LADIES` |
| `ItemType` | `PROP`, `COSTUME` |
| `Location` | `INDIA`, `USA`, `LONDON`, `PARIS` |
| `CheckoutStatus` | `AWAITING_HANDOVER`, `COMPLETED`, `CANCELLED` |
| `ReturnStatus` | `AWAITING_DROPOFF`, `COMPLETED`, `CANCELLED` |
| `ReturnCondition` | `GOOD`, `DAMAGED`, `LOST` |
| `EodStatus` | `AWAITING_EOD`, `VERIFIED`, `FAILED` |
| `ShipmentMode` | `CONTAINER`, `VEHICLE`, `AIR`, `HAND_CARRY` |
| `ShipmentLeg` | `ARRIVE_LONDON`, `LONDON_TO_PARIS`, `ARRIVE_PARIS`, `OUTBOUND_FROM_PARIS` |
| `ShipmentStatus` | `PLANNED`, `DEPARTED`, `ARRIVED`, `RECEIVED` |
| `AuditOutcome` | `SUCCESS`, `FAILURE`, `DENIED` |
| `AuditAction` | Defined in [13-audit-and-privacy.md](13-audit-and-privacy.md) |

Enums are **database enums**, not free-text columns. v1's status fields were strings
in a spreadsheet and drifted into variants that comparisons silently missed.

---

## Dates and time

All timestamps are `timestamptz`. All *dates* — expected return dates, planned
shipping dates — are `date`, interpreted in **Europe/Paris** (NFR-12, A-12).

"Today" is computed once per request from the event timezone and passed down, never
read from the browser. A volunteer on a phone with a US timezone must not see a
different overdue list from the volunteer standing next to them.
