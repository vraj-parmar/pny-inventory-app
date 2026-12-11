# 07 — Flow: Check-in

Returning props and costumes. Structurally the reverse of check-out, with three
complications the brief calls out: **partial quantities**, **returns on behalf of
someone else**, and **damage or loss**.

Satisfies FR-30 to FR-42. Depends on
[04-quantity-semantics.md](04-quantity-semantics.md) — particularly the check-in cap
and FIFO allocation.

---

## The flow

```mermaid
flowchart TD
    A[Desk → Check In] --> B{Who is returning?}
    B -->|themselves| C[Enter SID]
    B -->|on behalf| D[Search SID / name / item] --> D1[Record who is returning] --> C2[Loan owner selected]
    C --> E[Their outstanding items]
    C2 --> E
    E --> F[Select items and quantities]
    F --> G[Mark any damaged or lost]
    G --> H[Review and submit]
    H --> I[Drop-off list — stays open]
    I --> J[Confirm shelved · close]
```

---

## Step 1 — Identify the loan

**The ordinary case.** The volunteer enters the returner's SID. The screen lists
**only what that person currently has out** (FR-30) — never the whole catalogue.

**The on-behalf case (FR-37).** Someone arrives with items belonging to a person who
is not there. A separate entry point searches across:

- **SID** — they know the number of the person they are returning for
- **Name** — partial match on first name or surname
- **Prop or costume** — "who has C-014 out?", for when they only have the item

Search results are scoped to the volunteer's gender scope and show the person, their
outstanding items and due dates. Selecting one sets the **loan owner**.

The volunteer is then asked who is physically returning the items — an SID, resolved
against the directory the same way. This is recorded as `returnedByPersonId`
(FR-39), separate from the loan owner. *Whose loan closed* and *who stood at the
desk* are different questions and both get asked later.

## Step 2 — Select what is coming back

Each outstanding item shows:

| Shown | From |
|---|---|
| Code, name, location | `Item` |
| **Still owed** | `qty − verified − pending` — never gross ([04](04-quantity-semantics.md)) |
| Due date, flagged if overdue | Earliest open line |
| "N handed back · awaiting end-of-day check" | When `pendingReturnedQty > 0` |

That last line matters: without it, a reduced number looks like data loss and the
volunteer starts investigating a bug that is not there.

**The quantity stepper is capped at that person's still-owed amount (FR-34)** — never
the item total, never another holder's share. The server enforces the same cap
independently. This was a live v1 bug: the client capped correctly, the server
checked against the item-wide total, and a return larger than the holder's own share
could be accepted. See worked example 5 in
[04](04-quantity-semantics.md#5-multi-holder-cap--the-v1-server-bug).

## Step 3 — Partial returns (FR-32)

Returning fewer units than were taken is normal, not an error. Enter the number
actually being handed back.

The remainder **stays outstanding** against its original expected return date
(FR-33), so the person remains chaseable for exactly what they still have. Returned
units go to the EoD check; unreturned units never enter it.

Allocation across multiple check-outs of the same item is **FIFO by earliest due
date** — see [04](04-quantity-semantics.md#fifo-allocation). The volunteer never sees
or chooses this; they enter a number and the system attaches it to the right loans.

## Step 4 — Damage and loss (FR-40, FR-41)

Each selected item can be split by condition. The default is that everything is good;
damage and loss are opened by a "report a problem" affordance so the common path
stays fast.

| Condition | Effect |
|---|---|
| **Good** | Settles the loan. Goes to the EoD check |
| **Damaged** | Settles the loan (A-03). Increments `item.damagedQty`. Held out of circulation (A-05) |
| **Lost** | Settles the loan. Increments `item.lostQty`. `totalQty` is unchanged (A-04) |

Damaged and lost quantities require a short note describing what happened. Both
create return lines that are **already verified** (A-06) — there is nothing on a
shelf to count — but they still appear on the EoD checker's list for awareness.

All three settle the loan: the person walks away owing nothing. Neither damaged nor
lost units return to available stock. Worked example 4 in
[04](04-quantity-semantics.md#4-damage-and-loss) shows the arithmetic.

Damage and loss are exportable to Excel (FR-42) — see
[17-backup-and-exports.md](archive/17-backup-and-exports.md).

## Step 5 — Submit

A summary of loan owner, returner (if different), items, quantities and conditions,
with one primary action.

On submit, the server — in a single transaction:

1. Re-validates every quantity against live `stillOwed` for that person and item.
2. Creates the return transaction in `AWAITING_DROPOFF`, one return line per
   (item, condition), and the **`ReturnAllocation` rows** linking each to specific
   check-out lines by FIFO.
3. Updates `pendingReturnedQty` (good) or `verifiedReturnedQty` (damaged, lost) on
   the affected check-out lines, and the item's damaged/lost counters.
4. Writes the audit row.

**The loan settles here, not at drop-off.** This is what makes a return leave the
overdue list the instant it is handed in rather than lingering until someone shelves
it. See Rule 2 in [04](04-quantity-semantics.md#rule-2--does-this-person-still-owe-us-something-uses-still-owed).

Carries a `requestId` for idempotency, as check-out does.

## Step 6 — The drop-off list

On success, a list appears and stays on screen (FR-35), mirroring the check-out
pick-list:

- One line per item: code, name, quantity, destination as `Rack 3 · Row B · Box 12`.
- **Sorted by rack, then row, then box** — a walking order.
- Tickable as each item is shelved, with a running counter.
- Damaged items show a distinct destination cue so they are not shelved back into
  general stock.

Confirming closes the transaction (FR-36) and moves it to `COMPLETED`. Cancelling
reverses the allocations and reopens the loan.

---

## Edge cases

| Case | Behaviour |
|---|---|
| Person has nothing out | Clear empty state — "Nothing currently checked out to this SID" |
| Return exceeds still-owed | Refused on both client and server, naming the true figure |
| Second return submitted while the first is pending | Cap is already 0 — refused. The v1 double-return bug |
| Same submission twice | `requestId` returns the first result |
| Item spans several check-outs with different due dates | FIFO, earliest due first, invisible to the volunteer |
| Everything returned damaged or lost | Valid. Loan settles, nothing goes to the shelf, nothing needs an EoD count |
| Returner is out of the volunteer's gender scope | Blocked — scoping follows the **loan owner**, and the returner must also be resolvable |
| Loan owner is inactive in the directory | Return still permitted. Refusing a return because a record was disabled is never the right answer |
| Connection lost mid-submit | Loud failure; retry with the same `requestId` |

## What must not happen

- A return capped against the item total instead of the person's share
- A pending return counting as available stock
- A return that settles a loan without recording which check-out it repaid
- An on-behalf return that loses who physically handed the items in
- Damaged or lost units returning to available stock
