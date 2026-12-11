# 08 — Flow: End-of-day checks

A second pass over the day's returns, catching mistakes made at the desk. Someone
walks the tent, counts what is physically there, and confirms or fails each return.

Satisfies FR-50 to FR-55. Depends on
[05-state-machines.md](05-state-machines.md#3-return-line--the-eod-check) — the
guards there are not optional.

---

## Why this exists

The desk is fast and busy. Items get miscounted, the wrong line gets tapped, a person
says "all six" and hands over five. The EoD check is the reconciliation between
**what was recorded** and **what is on the shelf**.

Until a return passes this check, its units are **not available** to lend again
(Rule 1 in [04](04-quantity-semantics.md#rule-1--a-returned-but-unverified-unit-is-not-back-in-stock)).
That is the entire point: if the check finds them missing, they go back to
outstanding — which only works if nobody was allowed to lend them out in between.

---

## The flow

```mermaid
flowchart TD
    A[EoD → Returns to check] --> B[List grouped by location]
    B --> C[Pick a return line]
    C --> D[Shows: total on record · returned today]
    D --> E{Count matches?}
    E -->|yes| F[Verify] --> G[Units become available]
    E -->|no| H[Fail + reason] --> I[Allocations reversed]
    I --> J[Loan reopens · can go overdue]
```

## The checker's list

Everything with `eodStatus = AWAITING_EOD`, defaulting to today's returns.

Grouped by **location**, sorted rack → row → box, so the checker walks the tent once
rather than criss-crossing it. Each line shows:

| Shown | Why |
|---|---|
| Item code, name, location | To find it |
| **Quantity returned that day** | What to count (FR-51) |
| **Total quantity on record** | Context — the item's full picture (FR-51) |
| Who returned it, and on whose behalf | To ask a question if something is off |
| Time of the return | To find it in the day |

Damaged and lost lines appear on the list marked as **already settled — no count
needed** (A-06). They are shown for awareness, because a checker seeing three items
recorded as lost should know about it, but they need no action.

## Verifying

One action per line. On verify, the server — in a transaction:

1. **Re-reads the line and refuses anything not still `AWAITING_EOD`** (FR-54).
2. Re-checks the quantity against the check-out lines the allocations point at.
   Quantities are never trusted from submission time.
3. Moves `pendingReturnedQty` → `verifiedReturnedQty` on each allocated check-out
   line.
4. Writes the `EOD_VERIFIED` audit row.

The units are now available again.

## Failing

Failing requires a reason — a short reason code plus optional free text. The
codes cover what actually happens: `Not on shelf`, `Wrong quantity`,
`Wrong item`, `Other`.

On fail, the server — in a transaction:

1. Re-reads the line and refuses anything not still `AWAITING_EOD`.
2. Sets `eodStatus = FAILED`.
3. Sets `reversedAt` on **every** allocation belonging to that line — never deletes
   them.
4. Reduces `pendingReturnedQty` on each affected check-out line accordingly.
5. Writes the `EOD_FAILED` audit row with the reason.

The loan reopens. The person owes those units again (FR-52), against their original
expected return date, so they appear on the overdue list if that date has passed
(FR-53). Worked example 3 in
[04](04-quantity-semantics.md#3-failed-eod-check-reverses-the-whole-line) shows the
numbers.

**Failing changes no availability figure.** A pending return never made stock
available, so reversing it cannot take availability away. It only reopens the loan.
This is worth knowing when reading the dashboard after a failed check — the
availability number not moving is correct, not a bug.

---

## Three rules that are not negotiable

### 1. All-or-nothing per line

There is no partial verification. A line is either right or it is not. If the count
was wrong, fail it and enter a fresh check-in for the correct quantity.

A partial verify would mean splitting a line's allocations proportionally — exactly
the kind of derived arithmetic this data model exists to eliminate. v1 reached the
same conclusion for the same reason: approval was all-or-nothing there too.

### 2. Only `AWAITING_EOD` lines can be acted on (FR-54)

Re-read inside the transaction, every time. Matching on the line ID alone is not
enough, and a lock does not help — it serialises writes but cannot infer intent.

Two checkers with the same stale list is all it takes. The table in
[05-state-machines.md](05-state-machines.md#why-the-guard-is-not-optional) lists the
four real consequences of removing this guard, all of which happened in v1.

The UI reinforces it: a line that changed underneath you shows *"already checked by
Mayur at 21:04"* rather than silently doing nothing or, worse, succeeding.

### 3. Terminal means terminal

`VERIFIED` and `FAILED` cannot be revisited. A mistake is corrected by entering a
fresh check-in, which is visible in the record, rather than by editing the old
decision, which is not.

---

## Access (FR-55)

`eod.verify` is held by `EOD_CHECKER` and above — a grantable permission separate
from the desk role, so the people checking need not be the people who served.

EoD is **gender-scoped**: a checker sees only returns belonging to people within
their scope.

## Cadence — a live queue, cleared daily

Resolved by the owner (Q-03): the check is **not** a single evening batch.

- A return enters the queue **the moment it is submitted**, and anyone with
  `eod.verify` can work it at any time.
- The queue **defaults to everything outstanding**, not to today. A filter narrows
  it to a chosen day when someone genuinely wants to sweep.
- **The target is an empty queue by end of day**, and the dashboard shows the count
  against that.
- **Anything unchecked for more than a day is flagged** — a distinct badge on the
  row and a dashboard warning. Over a two-week event with heavy reuse, a return
  sitting unverified for three days is stock nobody can lend.

Continuous checking matters here because verification is what returns stock to
availability (Rule 1). Waiting until the evening to verify a costume returned at
10am keeps it off the shelf for a whole day of a two-week event where the same items
go out repeatedly.

Nothing about this weakens the guards: a line is still verified once, by one person,
with the state re-read in the transaction.

---

## Edge cases

| Case | Behaviour |
|---|---|
| Line already checked by someone else | Refused, showing who and when |
| Return spans several check-out lines | All its allocations verify or reverse together |
| Failed line's check-out was already overdue | Reappears as overdue immediately |
| Everything returned was damaged or lost | Nothing to count; lines are pre-verified and shown as such |
| Unchecked returns roll over past midnight | They stay in the queue. Nothing auto-verifies — ever |
| Item's location changed since the return | The list shows the current location |

## What must not happen

- A stale screen re-deciding a line that has already been checked
- A partial verify
- Anything auto-verifying because it is old
- A failed check silently changing availability
- Allocations being deleted rather than marked reversed
