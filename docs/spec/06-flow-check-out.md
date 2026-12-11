# 06 — Flow: Check-out

Collecting props and costumes. The single most-used screen in the app, run by a
volunteer on a phone, standing at a desk, with someone waiting.

Satisfies FR-10 to FR-23. Target: **under a minute** for a practised volunteer
(NFR-02).

---

## The flow

```mermaid
flowchart TD
    A[Sign in with Google] --> B[Desk → Check Out]
    B --> C[Enter SID]
    C -->|not found / out of scope| C1[Hard block — cannot collect]
    C -->|found| D[Confirm identity]
    D --> E{Phone on record?}
    E -->|no| E1[Prompt for number] --> F
    E -->|yes| E2[Show number · Correct number] --> F
    F[Select items and quantities] --> G[Expected return date]
    G --> H[Review and confirm]
    H --> I[Pick-list checklist — stays open]
    I --> J[Hand over · close]
```

Steps 1 and 2 of the brief are the landing page and Google sign-in — see
[12-access-control.md](12-access-control.md).

---

## Step 1 — Enter the SID

A single numeric-friendly field, autofocused, with a large keypad on mobile. The
volunteer asks for the SID and types it.

**An SID that is not in the directory is a hard block (FR-11).** The screen says the
SID was not found and that this person cannot collect, and offers only "try again".
There is no override, no "add them anyway", no free-text name entry. The directory is
authoritative (D12), and the desk is the worst possible place to be inventing person
records.

An SID outside the volunteer's gender scope returns the **same** "not found in your
area" outcome — never "exists but not yours", which would leak membership of the
other list. See [12-access-control.md](12-access-control.md).

Both outcomes are audited (`PERSON_LOOKUP_NOT_FOUND`, `PERSON_LOOKUP_OUT_OF_SCOPE`).

## Step 2 — Confirm identity

On a match, the name appears large and unambiguous for the volunteer to read back:

> **1042 — Nikhil Patel**
> Currently has **2 items** out

The outstanding count is shown because it is genuinely useful context — someone
collecting their fifth item today is worth a second glance — and it costs nothing to
compute.

The volunteer confirms this is the right person before continuing. This is the
verification step the brief asks for, and it is deliberately a positive action rather
than an implicit one.

## Step 3 — Phone number

The response carries a **`hasPhone` boolean**, never the number itself
([13](13-audit-and-privacy.md)).

**No number on record (FR-12)** — a prompt appears asking for one before the flow
continues:

- A country selector (defaulting to France, with the UK, India and the USA pinned to
  the top — the four countries this event draws from) plus a national number field.
- Stored E.164 (FR-13). Validation is real parsing, not a regex, so a French mobile
  entered with a leading zero is normalised rather than rejected.
- Skippable, but the skip is explicit and the prompt returns next time. A volunteer
  facing a queue should never be stuck behind a field.

**Number on record (FR-14)** — a **Show number** action reveals it. This calls the
audited reveal operation; the number is held in component state for the interaction
and is gone on navigation. A **Correct number** action edits it (FR-15), logging old
and new values.

## Step 4 — Select items

Multiple items in one transaction, each with its own quantity (FR-16).

- A search field over item code, name and category. Typing `C-01` or `dhoti` both
  work.
- Each result shows its code, name, **available quantity** and location.
- Adding an item gives it a quantity stepper, defaulting to 1, capped at
  `available(item)` (FR-23). The cap is a client convenience; the server re-checks it
  under a row lock ([05](05-state-machines.md)).
- Items with zero available are visible but not selectable, showing who has them out.
  Hiding them makes the volunteer think the item does not exist.

Selected items collect in a running list with a visible total, so the volunteer can
see at a glance that they have five lines when the person asked for five things.

## Step 5 — Expected return date

One date field, **defaulting to today** (FR-17), with quick options for today,
tomorrow and a date picker.

The date applies to the whole transaction by default. A per-line override is
available but collapsed — mixed dates are supported (A-07) but are the exception, and
putting them front and centre would slow down the common case.

## Step 6 — Review and confirm

A summary of person, items, quantities and return date, with one primary **Confirm**
action (FR-18). Nothing has been written yet.

On confirm, the server — in a single transaction:

1. Re-validates the person, scope and every quantity against live availability, with
   a row lock per item taken in a consistent order.
2. Creates the transaction in `AWAITING_HANDOVER` and its lines. **Stock is committed
   here** ([05](05-state-machines.md)).
3. Writes the `CHECKOUT_CONFIRMED` audit row in the same transaction.

The submit carries a client-generated `requestId`. A double-tap or a retry on bad
signal returns the first result rather than creating a second transaction (NFR-06).

If an item became unavailable between selection and confirmation, the whole
transaction is refused with a message naming the item and its true availability.
Partial success would leave the volunteer holding a pick-list that does not match
what was actually reserved.

## Step 7 — The pick-list

On success, a pick-list appears and **stays on screen** (FR-19, FR-20). This is the
volunteer's working document while they walk the tent.

- One line per item: code, name, quantity, and location as `Rack 3 · Row B · Box 12`.
- **Sorted by rack, then row, then box** — a walking order, not the order the items
  were selected.
- Each line is a **checkbox** the volunteer ticks as they collect it (FR-21), with a
  running "4 of 6 collected" counter.
- It survives navigation and refresh. Losing this list mid-collection means starting
  the walk again, so it is restored from the server rather than held in memory.
- Location parts that are blank are omitted rather than rendered as `Rack · Row ·`.
  An item with no location shows **"Location not set"** in a warning style — that is
  a real data problem the volunteer needs to see.

The close action is only enabled once every line is ticked, and asks for
confirmation: *"Confirm all items collected and handed to Nikhil Patel?"* This
transitions the transaction to `COMPLETED` (FR-22) and is the end of the check-out.

**Cancelling instead of completing** is available for when an item turns out not to
be on the shelf. It transitions to `CANCELLED` and releases the stock — important,
because the alternative is stock that the system believes is out and nobody has.

---

## Edge cases

| Case | Behaviour |
|---|---|
| SID not in directory | Hard block for a volunteer. An admin or owner can issue a temporary ID (FR-11a) |
| SID out of gender scope | Identical "not found in your area" response |
| Person inactive in the directory | Blocked, with a distinct message directing to an admin |
| Requested qty exceeds availability | Refused at confirm, naming the item and true figure |
| Item has no location set | Appears on the pick-list with a visible "location not set" warning |
| Connection lost before confirm | Nothing written. A clear failure, never a fake success (NFR-04) |
| Connection lost after confirm | The `requestId` makes the retry return the original transaction |
| Volunteer abandons mid-form | `CHECKOUT_STARTED` + `CHECKOUT_ABANDONED` audit, no transaction row |
| Left in `AWAITING_HANDOVER` overnight | Surfaced on the dashboard as an incomplete transaction |
| Group lead's SID entered | Diverts to the group flow — see [10](archive/10-flow-pny-groups.md) |

## What must not happen

- A person being created at the desk
- A phone number appearing without an explicit, audited reveal
- Stock committing at handover rather than at confirmation
- A pick-list that survives a failed submission
- A partial write when one line of a multi-item transaction fails

---

## Temporary IDs (FR-11a)

Added 2026-08-20. Somebody turns up who is genuinely entitled to collect and is
not on the roster — a late addition, a coach party, a name spelled differently
in two systems. The desk previously had nowhere to go.

**The block moved; it was not lifted.**

| | Directory person | Temporary person |
|---|---|---|
| Who can create | Nobody — imported | **Admin or owner only** |
| Name | From the file | Typed |
| Gender | From the file | Chosen — there is no "unknown", and a person the query cannot match is invisible to everyone |
| Phone | Optional | **Required** |
| Email | Optional | **Required** |
| Reason | — | **Required**, recorded permanently |

A temporary person is **harder** to create than a directory one, and that is
the point. They do not know their own ID, so there must be a way to reach them;
a directory person is chaseable because they are in the directory.

**The ID is shown on screen, large, the moment it is issued.** The admin reads
it out and writes it down. The email is a second copy — if it never arrives,
nothing is lost, and the flow does not wait on a mailbox.

`T-0001` upward, from a Postgres sequence rather than `MAX + 1`, so a number is
never reused even if a row is deleted — the audit log outlives the person, and
a reissued ID would conflate two people in the permanent record.

They are flagged as temporary on the desk identity card, in the directory, and
in the backup Sheet — where `WHO IS WHO` carries a `Type` column and the offline
lookup appends **⚠ TEMPORARY ID** to the name. Without that, the paper fallback
would resolve a `T-` ID exactly like a real one.

**Group leads stay directory-only** (A-09). A lead carries a hundred people's
props; that is not a place for somebody nobody could verify.

**Retiring.** An admin closes one out once it has been matched to a real record.
It refuses while they still hold anything — retiring somebody mid-loan hides
them while their items are out. Nothing is deleted: loans, returns and audit
entries survive, and `lookupBySid` already refuses an inactive person with a
distinct message.
