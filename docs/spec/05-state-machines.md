# 05 — State Machines

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: the transit lifecycles. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Four lifecycles. Every transition is a server-side operation that **re-reads the
current state inside the database transaction** before acting. Matching on an entity
ID alone is never sufficient — the screen that issued the request may be minutes
stale, and two people may be looking at the same list.

Depends on [03-data-model.md](03-data-model.md) and
[04-quantity-semantics.md](04-quantity-semantics.md).

---

## 1. Check-out transaction

```mermaid
stateDiagram-v2
    [*] --> AWAITING_HANDOVER : confirm (stock committed)
    AWAITING_HANDOVER --> COMPLETED : items handed over
    AWAITING_HANDOVER --> CANCELLED : collection abandoned
    COMPLETED --> [*]
    CANCELLED --> [*]
```

| Transition | Guard | Effect |
|---|---|---|
| → `AWAITING_HANDOVER` | Every line's qty ≤ `available(item)`, re-checked under a row lock | Creates lines; **stock is committed here** |
| → `COMPLETED` | Status is still `AWAITING_HANDOVER` | Sets `completedAt`. No quantity change |
| → `CANCELLED` | Status is still `AWAITING_HANDOVER` | Deletes/voids the lines and releases the stock |

**Stock commits at confirmation, not at handover.** The volunteer confirms, then
walks to the racks. If stock only committed on their return, a second desk could
promise the same last unit while they walked. `AWAITING_HANDOVER` therefore already
counts as on loan.

**A form abandoned before confirmation writes no row.** Nothing was committed, so
there is nothing to reverse. The abandonment is recorded as an audit event instead
(FR-90) — see [13-audit-and-privacy.md](13-audit-and-privacy.md).

A transaction left in `AWAITING_HANDOVER` overnight is a real operational signal: it
means stock was committed and nobody confirmed it left the tent. The dashboard
surfaces these, and the runbook covers resolving them.

---

## 2. Return transaction

```mermaid
stateDiagram-v2
    [*] --> AWAITING_DROPOFF : submit (loans settled)
    AWAITING_DROPOFF --> COMPLETED : items shelved
    AWAITING_DROPOFF --> CANCELLED : abandoned
    COMPLETED --> [*]
    CANCELLED --> [*]
```

| Transition | Guard | Effect |
|---|---|---|
| → `AWAITING_DROPOFF` | Every line's qty ≤ `stillOwed(person, item)` | Creates return lines **and their allocations**; loans settle here |
| → `COMPLETED` | Status is still `AWAITING_DROPOFF` | Sets `completedAt` |
| → `CANCELLED` | Status is still `AWAITING_DROPOFF` | Reverses allocations; the loan reopens |

Settling at submission is what lets a return leave the overdue list the moment it is
handed in (Rule 2 in [04](04-quantity-semantics.md)). The drop-off confirmation is
about shelving, not about ownership.

---

## 3. Return line — the EoD check

```mermaid
stateDiagram-v2
    [*] --> AWAITING_EOD : GOOD line created
    [*] --> VERIFIED : DAMAGED or LOST line created
    AWAITING_EOD --> VERIFIED : check passes
    AWAITING_EOD --> FAILED : check fails
    VERIFIED --> [*]
    FAILED --> [*]
```

**`VERIFIED` and `FAILED` are terminal.** Neither can be revisited. A wrong decision
is corrected by entering a fresh check-in, which is visible in the record, rather
than by editing the old one, which is not.

| Transition | Guard | Effect |
|---|---|---|
| → `VERIFIED` (on create) | Condition is `DAMAGED` or `LOST` | Increments the item's `damagedQty` / `lostQty` and the line's `verifiedReturnedQty` |
| `AWAITING_EOD` → `VERIFIED` | Line is **still** `AWAITING_EOD`, re-read in the transaction; qty re-checked against the checkout lines it allocates to | Moves `pendingReturnedQty` → `verifiedReturnedQty`. Stock becomes available |
| `AWAITING_EOD` → `FAILED` | Line is **still** `AWAITING_EOD`, re-read in the transaction | Sets `reversedAt` on every allocation; `pendingReturnedQty` drops. The loan reopens and can go overdue |

### Why the guard is not optional

v1 matched on an entry ID alone. Its own notes record four real consequences, all
verified. Two approvers with the same stale list is all it takes — last write wins.

| Action without the guard | What happened |
|---|---|
| Verify, then fail the same line | Quantities reset — **a verified return silently undone**, the holder owes it again |
| Fail, then verify the same line | **Phantom return** — a refused return counts as settled |
| Fail aimed at a check-*out* row | **The check-out is erased** — stock returns to available with nobody having handed it back |
| Verify aimed at a check-*out* row | The loan **vanishes** from the return list entirely |

A database lock does not help here. It serialises the writes but cannot infer intent.
Only re-reading the state and refusing anything that is not `AWAITING_EOD` does.

### Other invariants

- **All-or-nothing per line.** No partial verification. The correct quantity is
  re-entered as a fresh check-in. See example 3 in
  [04](04-quantity-semantics.md#3-failed-eod-check-reverses-the-whole-line).
- **Failing is numerically inert on the item.** A pending return never made stock
  available, so reversing it changes no availability figure — it only reopens the
  loan. Availability is unchanged before and after.
- **Quantities are re-checked at verification time**, never trusted from submission
  time. A return cannot be verified for more than the holder had out, even if it
  passed when submitted.

---

## 4. Shipment

```mermaid
stateDiagram-v2
    [*] --> PLANNED
    PLANNED --> DEPARTED : departure confirmed
    DEPARTED --> PLANNED : un-confirm
    DEPARTED --> ARRIVED : arrival confirmed
    ARRIVED --> DEPARTED : un-confirm
    ARRIVED --> RECEIVED : counted and located
    RECEIVED --> [*]
```

| Transition | Guard | Effect |
|---|---|---|
| `PLANNED` → `DEPARTED` | Has at least one line | Sets `departedAt` + `departedByUserId` |
| `DEPARTED` → `PLANNED` | **Not yet arrived** | Clears departure fields |
| `DEPARTED` → `ARRIVED` | Departure is set | Sets `arrivedAt` + `arrivedByUserId` |
| `ARRIVED` → `DEPARTED` | **Not yet received** | Clears arrival fields |
| `ARRIVED` → `RECEIVED` | Every line has a `receivedQty`; a discrepancy carries a note | Creates/updates tent stock and locations |

**Movement is reversible until it is counted; `RECEIVED` is terminal.** Confirmations
before receiving are just ticks, and people mis-tick — undoing must be easy. Once
receiving has set real quantities and locations, unwinding it would silently alter
tent stock, so corrections go through an explicit stock adjustment instead.

**You cannot have arrived without having left.** Un-confirming a departure also
requires the arrival to be un-confirmed first, enforced server-side inside the
transaction as well as by a disabled control in the UI. v1 enforced exactly this
rule for the same reason.

---

## Cross-cutting rules

Applies to every transition above.

1. **Re-read state inside the transaction.** Never act on the status the client
   sent — only on what the row says now.
2. **Refuse, don't coerce.** A transition from an unexpected state returns a clear
   error naming the current state. It never "fixes up" and proceeds.
3. **Lock the contended row.** Anything touching availability takes a row lock on
   the `Item` first, in a consistent order, so concurrent desks serialise rather than
   race (NFR-05).
4. **Audit inside the same transaction.** The audit row commits with the change or
   not at all (NFR-07).
5. **Idempotency.** Transaction creation is keyed by `requestId`. Single-row
   transitions need no key — the state guard already makes a repeat a no-op, which
   is what idempotency means here.
