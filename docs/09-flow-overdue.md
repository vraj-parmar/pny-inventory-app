# 09 — Flow: Overdue and upcoming returns

Who has not brought things back, so they can be contacted.

Satisfies FR-33, FR-53, FR-60 to FR-64.

---

## The definition

> A person is overdue for an item when their **still owed** quantity is greater than
> zero and the check-out line's expected return date has passed.

Two parts of that are load-bearing:

- **Still owed**, not on loan and never gross (FR-61). Someone who handed items back
  an hour ago is not overdue, even though the EoD check has not run and the stock is
  not yet available. Chasing them would be wrong.
- **Per check-out line**, not per person. Someone can be overdue on one line and
  perfectly fine on another with a later date. See worked example 2 in
  [04](04-quantity-semantics.md#2-partial-return-with-fifo-spill).

"Today" is computed once per request in **Europe/Paris** (NFR-12). A volunteer whose
phone thinks it is still yesterday must not see a different list from the person next
to them.

---

## The screen

Two tabs, matching how the question actually gets asked.

### Overdue

| Group | Contents | Emphasis |
|---|---|---|
| **Overdue** | Due before today, **oldest first** | Red, most urgent at the top |
| **Due today** | Due today | Amber |

### Upcoming

| Group | Contents |
|---|---|
| **Tomorrow** | Due tomorrow |
| **Later** | Everything after, chronologically |

Rows group by **person + item + due date**, so two check-outs of the same item by the
same person on different dates stay separate — they are separate obligations with
separate deadlines.

Each row shows:

| Shown | Notes |
|---|---|
| SID and name | Within gender scope only |
| Item code, name | |
| **Still owed** | The only quantity shown |
| Due date and days overdue | |
| "N handed back · awaiting end-of-day check" | Only when `pendingReturnedQty > 0` |

That last line exists because a reduced quantity otherwise looks like data loss.
Somebody will notice the number went down before the check ran and start
investigating a bug that is not there.

### Filters

Collapsible, so they do not eat screen height on a phone: **SID**, **name**,
**item**, and a clear-all that appears only when something is active.

---

## Contacting people (FR-62)

Each row offers **Show number** — the same audited reveal used everywhere else
([13](13-audit-and-privacy.md)). The number is fetched on demand, logged with the
chase as its context, and gone on navigation.

There is no bulk reveal and no "show all numbers" on this screen. Chasing twenty
people means twenty deliberate, logged actions. That friction is intentional: a
screen that hands over every number at once is a contact-list export wearing a
different hat.

A bulk contact export exists for genuine mass communication, and it is **owner-only
and audited** — see [17-backup-and-exports.md](archive/17-backup-and-exports.md).

---

## Log return shortcut

Every row links straight into check-in with that person and item pre-selected. The
overdue list is where someone realises an item needs chasing; making them navigate
away and retype the SID is how the list stops getting used.

---

## Interaction with the EoD check

A failed EoD check reopens a loan (FR-53). If its expected return date has passed,
the row **reappears on the overdue list immediately** — no batch job, no overnight
recalculation, because overdue is derived from the counters rather than stored.

This is the loop that makes the whole design work:

```
check-out → return recorded → loan leaves the overdue list
                                     ↓
                            EoD check fails
                                     ↓
                    allocations reversed → loan reopens
                                     ↓
                          back on the overdue list
```

---

## Export (FR-64)

Excel, respecting the caller's gender scope, containing SID, name, item, quantity
still owed, due date and days overdue. **No phone numbers** — those come only from
the audited per-person reveal or the owner-only contact export.

---

## Edge cases

| Case | Behaviour |
|---|---|
| Everything handed back, awaiting EoD | **Not** overdue. Row disappears, with the awaiting-check line shown on the check-in screen |
| Partial return, remainder due later | Only the later line remains, against its own date (FR-33) |
| Partial return, remainder already overdue | Shows the remainder only, never the original quantity |
| Item returned damaged or lost | Loan settled. Not overdue |
| Person deactivated in the directory | Still listed — they still have the item |
| Group lead overdue | Listed under the lead's SID, with the group name shown (FR-75) |
| Failed EoD reopens a past-due loan | Reappears immediately |

## What must not happen

- Gross quantity on this screen
- Someone chased for items they have already handed back
- Any bulk phone reveal
- "Today" derived from the browser's clock
