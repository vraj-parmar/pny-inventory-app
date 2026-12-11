# 10 — Flow: PNY groups

One day of the event works differently. Around **100 groups** collect at once, each
via a single group lead. Their requirements are known in advance, so the desk skips
item selection entirely.

Satisfies FR-70 to FR-77.

---

## The idea

Ordinary check-out asks "what do you need?" at the desk. With a hundred groups
arriving together that question is the bottleneck — and the answer is already known,
because it was collected weeks earlier.

So for PNY the desk asks only **"what is your SID?"**, shows the group's pre-planned
list, and the volunteer confirms it. Everything after that is the ordinary flow.

**A group allocation is a plan, not a loan.** It reserves nothing and moves no stock
([03](../03-data-model.md#pny-groups)). Availability stays honest right up to the moment
items leave the shelf, and the plan can be edited freely until then.

---

## Before the day

### Defining groups (FR-70, FR-71)

An admin creates each group with a name, a **lead SID** (FR-71), and its gender. The
lead must be in the directory (A-09) — the same hard rule as everywhere else.

Allocations are then added: item, planned quantity. Bulk entry via paste or import
matters here, because a hundred groups entered one line at a time is a week of work.
See [18-operations-runbook.md](../18-operations-runbook.md).

The group screen shows a live **feasibility check** — total planned across all groups
versus `totalQty` per item — so over-allocation is caught while there is still time
to source more, rather than at 9am on the day when the fourth group finds the shelf
empty.

> Over-allocation is a **warning, not a block**. Groups are planned by different
> people over weeks, and refusing to save a plan because another group also wants
> the item just moves the problem into a spreadsheet where nobody can see it.

### Packing ahead (FR-77)

Groups can be physically packed and boxed before the day. Each allocation records
`packedQty`, who packed it and when, and the group is marked packed once complete.

The packing view groups by **item location**, sorted rack → row → box — a picking
walk, not a group-by-group scramble. Packing five groups' worth of one costume in one
stop is the whole efficiency gain.

A group whose `packedQty` differs from `plannedQty` is flagged. Finding that out
while packing is cheap; finding out at the desk is not.

---

## On the day

```mermaid
flowchart TD
    A[Desk → Check Out] --> B[Enter SID]
    B --> C{SID is a group lead?}
    C -->|no| D[Ordinary check-out]
    C -->|yes| E[Group's planned list appears]
    E --> F[Confirm identity and group]
    F --> G[Review · adjust quantities · add or remove]
    G --> H[Expected return date]
    H --> I[Confirm]
    I --> J[Pick-list checklist]
    J --> K[Hand over · close]
```

### Detection

The volunteer uses the **same check-out entry point** — there is no separate "PNY
mode" to remember to switch into. Entering an SID that leads a group diverts to the
group flow automatically (FR-72).

If an SID leads a group *and* wants a personal item, both are possible: the group
list appears, and the volunteer can add items to it as normal.

### Confirmation and changes (FR-73)

The planned list appears with item, quantity and location. The volunteer reads it
back to the lead and can:

- **Change quantities** — a group turns up needing four, not six
- **Remove items** — no longer needed
- **Add items** — same picker as ordinary check-out

Changes affect **this collection only**. The stored `GroupAllocation` plan is not
rewritten by what happens at the desk; the plan is a record of what was agreed
beforehand and stays useful for comparison. Deliberate edits to the plan happen on
the group admin screen.

Availability is checked at confirmation like any other check-out. A planned item that
is no longer available is refused with its true figure — the plan reserved nothing.

### From here it is an ordinary check-out (FR-74)

Expected return date, confirmation, pick-list checklist sorted by location, handover.
Everything in [06-flow-check-out.md](../06-flow-check-out.md) applies unchanged.

The transaction records `groupId`, so it is identifiable as a group collection
without being a different kind of thing.

---

## Responsibility and return (FR-75, FR-76)

**The loan belongs to the group lead.** Every `CheckoutLine` carries the lead's
`personId`. They collected it and they are responsible for returning it.

Consequences that follow automatically, with no group-specific logic:

- The lead appears on the overdue list for anything the group has not returned, with
  the group name shown for context.
- Check-in under the lead's SID lists everything the group has out (FR-76).
- Partial returns work exactly as usual — a group returning half its costumes leaves
  the rest outstanding against the lead.
- Damage and loss are recorded against the returning transaction as usual.

**Group-wise check-in** is the ordinary check-in screen: the lead's SID shows the
whole group's items. The volunteer selects what has come back. Because a group loan
is one person's loan, nothing about the check-in flow needs to know groups exist.

### Changing the lead

Resolved by the owner (Q-05): **the lead can be changed freely until the group has
collected, and not afterwards.**

| Group state | Can the lead change? |
|---|---|
| Planned, nothing collected | **Yes.** Freely editable, audited as `GROUP_LEAD_CHANGED` |
| Has an outstanding loan | **No.** `group.setLead` is refused, naming the open transaction |
| Everything returned and verified | **Yes.** Nothing is charged to the old lead |

While the group is a plan it reserves nothing, so swapping the lead changes only who
will be responsible — cheap and reversible. Once they have collected, the loan is
theirs: reassigning it would rewrite live check-out lines, move someone's overdue
obligations onto a person who never stood at the desk, and leave the audit trail
saying two different things about who took the items.

If a lead genuinely becomes unavailable mid-event, the path is to return the items
under the original lead and check them out again under the new one. Slower, and
correct.

---

## Edge cases

| Case | Behaviour |
|---|---|
| Lead's SID not in the directory | Group cannot be created. Same hard rule as everywhere |
| Lead is out of the volunteer's gender scope | Blocked, scoped by the group's gender |
| Group has no allocations | Falls through to ordinary check-out with a note |
| A planned item is unavailable on the day | Refused at confirmation with the true figure |
| Lead collects twice in a day | Second collection shows the plan again; already-collected quantities are visible so nothing is doubled by accident |
| Someone other than the lead arrives | Blocked. The loan must attach to the lead. Change the lead first — possible only while nothing is collected |
| Group returns via someone else | Ordinary on-behalf return against the lead's SID |
| Planned total exceeds stock | Warned at planning time, refused at collection time |

## What must not happen

- A group allocation reserving or moving stock
- The plan being silently rewritten by desk-side changes
- A group loan attaching to anyone but the lead
- A separate "PNY mode" the volunteer has to remember to enter
