# 04 — Quantity Semantics

> **This is the most important document in the set.** For one person and one item
> there are several different numbers, and mixing them up is the single easiest way
> to introduce a bug here. v1 shipped at least three live bugs from exactly this
> confusion. Every quantity in the app resolves to one of the definitions below —
> if you find yourself inventing a fourth, stop.

Depends on [03-data-model.md](03-data-model.md).

---

## The counters

Every `CheckoutLine` carries three numbers:

| Field | Meaning |
|---|---|
| `qty` | Units taken. **Immutable** once written |
| `verifiedReturnedQty` | Units repaid **and** EoD-verified |
| `pendingReturnedQty` | Units repaid, awaiting the EoD check |

Everything else is derived from these.

## The three views

| View | Formula | Answers | Used by |
|---|---|---|---|
| **On loan** | `qty − verifiedReturnedQty` | "How many units are still charged to this person and therefore not on the shelf?" | Availability, "who has what", dashboard |
| **Awaiting EoD** | `pendingReturnedQty` | "How many have been handed in but not yet verified?" | Display only, never arithmetic |
| **Still owed** | `qty − verifiedReturnedQty − pendingReturnedQty` | "How many does this person genuinely still have to hand back?" | Overdue chasing, the check-in cap |

Aggregate over a person's open lines for a per-person figure; over all lines for an
item for a per-item figure.

### Availability

```
available(item) = item.totalQty
                − onLoan(item)
                − item.damagedQty
                − item.lostQty
```

with the invariant, checkable at any moment:

```
totalQty = available + onLoan + damagedQty + lostQty
```

## Three rules that follow

### Rule 1 — a returned-but-unverified unit is not back in stock

Availability uses **on loan**, which only subtracts *verified* returns. Something
handed back an hour ago but not yet checked is deliberately still unavailable. If it
turns out not to be on the shelf, the EoD check catches it and the units go back to
outstanding — which only works if nobody was allowed to lend them out meanwhile.

### Rule 2 — "does this person still owe us something?" uses **still owed**

The overdue list and the check-in cap both subtract pending returns. This is what
makes a return leave the overdue list the *instant* it is handed in, rather than
lingering until someone verifies it. A person who has handed everything back must
never be chased.

Note that Rules 1 and 2 point in opposite directions on purpose. A pending return is
simultaneously *not yet back in stock* (Rule 1) and *no longer owed* (Rule 2). Both
are true. The units are in limbo, and limbo belongs to neither pool.

### Rule 3 — never display gross

"Ever taken out, ignoring returns" is not one of the three views and must never
reach a screen. This was a live v1 bug: the return list showed the gross checkout
quantity, so someone who had already had 5 of 10 verified back was still told they
had 10 outstanding.

If you need it for an audit view, compute it explicitly and label it
"total ever taken" — never let it stand in for an outstanding figure.

---

## FIFO allocation

When a return arrives, the units must be attached to specific check-outs. v1 never
recorded this and had to re-infer it on every read; v2 writes it down once, at the
moment of return, as `ReturnAllocation` rows.

**The rule:** allocate to the person's open lines for that item, **earliest
`expectedReturnDate` first**, then earliest `createdAt` as a tie-break. Fill each
line up to its still-owed amount before moving to the next.

**Why this direction.** Allocate the *settled* amount to the earliest due date, so
what remains outstanding sits on the *later* dates. Getting this backwards — leaving
the earliest date outstanding — keeps someone flagged as overdue after they have
already handed those items back. This is easy to get wrong and was called out as a
trap in v1's own notes.

---

## Worked examples

Compute these by hand against the formulas above. The scenarios in
[19-delivery-plan.md](19-delivery-plan.md) use the same cases and must produce the
same numbers.

### 1. Simple full cycle

`C-014`, `totalQty = 10`. SID `1001` takes 4, due 2026-09-05.

| Moment | `qty` | `V` | `P` | On loan | Still owed | Available |
|---|---|---|---|---|---|---|
| After check-out | 4 | 0 | 0 | 4 | 4 | 6 |
| After returning 4 (good) | 4 | 0 | 4 | 4 | **0** | **6** |
| After EoD verifies | 4 | 4 | 0 | 0 | 0 | 10 |

Note the middle row — the person owes nothing, but the stock is not yet available.
That is Rules 1 and 2 disagreeing correctly.

### 2. Partial return with FIFO spill

`P-007`, `totalQty = 20`. SID `2002` holds two lines:

- `L1` — qty 5, due **2026-09-01**
- `L2` — qty 3, due **2026-09-04**

On loan 8, available 12. On 2026-09-02 they return **6** good.

FIFO fills `L1` first (5), then spills 1 into `L2`:

| Line | `qty` | `V` | `P` | Still owed | Due |
|---|---|---|---|---|---|
| `L1` | 5 | 0 | 5 | **0** | 2026-09-01 |
| `L2` | 3 | 0 | 1 | **2** | 2026-09-04 |

The remaining 2 sit on the **later** due date, so on 2026-09-02 this person is *not*
overdue. Allocating the other way round would have left 2 outstanding against
2026-09-01 and wrongly flagged them.

After the EoD check passes: `L1` V=5 P=0, `L2` V=1 P=0. On loan 2, available 18.

### 3. Failed EoD check reverses the whole line

Continuing example 2 — the checker cannot find all 6 on the shelf and fails the line.

**Verification is all-or-nothing per return line.** A failed line reverses entirely;
the correct quantity is then re-entered as a fresh check-in. There is no partial
verify, for the same reason v1 had no partial approve: a half-verified line
reintroduces exactly the proportional arithmetic this model exists to eliminate.

| Line | `qty` | `V` | `P` | Still owed | Due | Overdue on 2026-09-02? |
|---|---|---|---|---|---|---|
| `L1` | 5 | 0 | 0 | **5** | 2026-09-01 | **Yes** |
| `L2` | 3 | 0 | 0 | **3** | 2026-09-04 | No |

Both allocations get `reversedAt` set — never deleted. The person owes 8 again,
`L1` is overdue, and available returns to 12. This satisfies FR-52 and FR-53.

### 4. Damage and loss

`C-021`, `totalQty = 6`. SID `3003` holds `L1` qty 3, due 2026-09-10. They return
1 good, 1 damaged, 1 lost — **three return lines**.

`DAMAGED` and `LOST` lines are created already `VERIFIED` (A-06): there is no shelf
count to confirm. Only the `GOOD` line waits for the check.

| Moment | `V` | `P` | On loan | Still owed | damaged | lost | Available |
|---|---|---|---|---|---|---|---|
| After return | 2 | 1 | 1 | **0** | 1 | 1 | 3 |
| After EoD verifies the good line | 3 | 0 | 0 | 0 | 1 | 1 | **4** |

Final check of the invariant: `6 = 4 available + 0 on loan + 1 damaged + 1 lost`. ✓

All three conditions settle the loan — the person walks away owing nothing (A-03) —
but damaged and lost units never return to available stock.

### 5. Multi-holder cap — the v1 server bug

`P-030`, `totalQty = 6`. SID `A` holds 5, SID `B` holds 1. On loan 6, available 0.

`B` attempts to return **6**.

- Cap = `stillOwed(B, P-030)` = **1**. Rejected.
- v1's server checked against the item-wide total of 6 and would have accepted it,
  crediting `B` with units that were never theirs and leaving `A`'s loan intact but
  the shelf count wrong.

The cap is `stillOwed` **for that person and item** — never the item total, never
another holder's share. Enforced on both the client and the server (FR-34).

### 6. Double submit and double return

Two different failures that look alike:

- **Same `requestId` twice** (double-tap, retry on bad signal): the unique constraint
  rejects the second insert and the server returns the first transaction's result.
  Nothing is allocated twice.
- **A second, genuinely new return while the first is still pending**: the cap is
  `stillOwed`, which already subtracts the pending return, so it is 0 and the second
  is rejected. In v1 pending check-ins were invisible to the cap, so the same units
  could be handed back twice and only failed later at approval with a confusing
  error.

### 7. On-behalf return

SID `4004` owes 3 of `C-005`. SID `4005` brings them to the desk.

- `ReturnTransaction.personId = 4004` — whose loan closes
- `ReturnTransaction.returnedByPersonId = 4005` — who stood at the desk

Every allocation settles `4004`'s lines. `4005` gains nothing and owes nothing; they
appear only in the record of who handed the items in (FR-39).

---

## Where each view is allowed to appear

| Screen | Uses | Never uses |
|---|---|---|
| Item availability, check-out picker | Available | Still owed |
| Check-in item list and quantity cap | Still owed | On loan, item total |
| Overdue / chase list | Still owed | On loan, gross |
| "Who has this item out" | On loan | Gross |
| EoD checker list | Awaiting EoD, plus on loan for context | — |
| Dashboard tiles | Available, on loan, still owed — each labelled | Gross |

When a person has units awaiting verification, the check-in and overdue screens show
a secondary line — *"3 handed back · awaiting end-of-day check"* — so a reduced
figure explains itself instead of looking like data loss.

---

## Reconciliation

The counters on `CheckoutLine` are derived data kept in step transactionally. Derived
data drifts; assume it will and check.

A reconciliation job runs on a schedule and on demand, re-deriving everything from
the allocation rows and reporting any mismatch. It never repairs silently — a
mismatch is a bug, and quietly patching the number destroys the evidence.

| # | Check |
|---|---|
| R1 | `verifiedReturnedQty` equals the sum of non-reversed allocations whose return line is `VERIFIED` |
| R2 | `pendingReturnedQty` equals the sum of non-reversed allocations whose return line is `AWAITING_EOD` |
| R3 | `verifiedReturnedQty + pendingReturnedQty ≤ qty` on every line — no line is over-repaid |
| R4 | No non-reversed allocation belongs to a `FAILED` return line |
| R5 | `available(item) ≥ 0` and `onLoan(item) ≥ 0` for every item |
| R6 | `totalQty = available + onLoan + damagedQty + lostQty` for every item |
| R7 | Every `CheckoutLine.personId` equals its transaction's `personId` |
| R8 | The sum of a return line's allocations equals the line's `qty` |

R5 and R6 are the ones an operator can act on: a negative availability means stock
has been lent that does not exist, and the dashboard should surface it rather than
wait for someone to run a job.
