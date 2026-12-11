# Documentation Index

Specification for the PNY Inventory App — a logistics system for the Paris Community
Festival. **These documents are the specification; the code follows them.** When
they disagree, one of them is a bug.

---

## Reading order

**New to the project?** Read 01, then 04, then whichever flow you are working on.

| # | Document | What it covers |
|---|---|---|
| 01 | [Overview](01-overview.md) | The event, the two products, scope, glossary, v1 background |
| 02 | [Requirements](02-requirements.md) | Numbered FR / NFR, assumptions, open questions |
| 03 | [Data Model](03-data-model.md) | ERD, every table and column, enums, identifiers |
| 04 | [Quantity Semantics](04-quantity-semantics.md) | ★ The three views, FIFO allocation, worked examples |
| 05 | [State Machines](05-state-machines.md) | Lifecycles, transitions, guards |
| 06 | [Flow: Check-out](06-flow-check-out.md) | SID → identity → items → date → pick-list |
| 07 | [Flow: Check-in](07-flow-check-in.md) | Returns, partial, on-behalf, damage and loss |
| 08 | [Flow: EoD Checks](08-flow-eod-checks.md) | ★ Verification, failure reversal, guards |
| 09 | [Flow: Overdue](09-flow-overdue.md) | Who has not returned, chasing |
| 10 | [Flow: PNY Groups](10-flow-pny-groups.md) | Group planning, packing, lead collection |
| 11 | [Flow: Transit](11-flow-transit.md) | ★ Shipments, legs, Paris receiving |
| 12 | [Access Control](12-access-control.md) | ★ Roles × gender scope, auth, enforcement |
| 13 | [Audit and Privacy](13-audit-and-privacy.md) | ★ Audit log, phone policy, data protection |
| 14 | [UI and Navigation](14-ui-and-navigation.md) | IA, mobile patterns, dashboard, design system |
| 15 | [API Operations](15-api-operations.md) | Every operation, its capability and audit event |
| 16 | [Architecture](16-architecture.md) | Stack, concurrency, environments, deployment |
| 17 | [Backup and Exports](17-backup-and-exports.md) | Sheet mirror, exports, restore |
| 18 | [Operations Runbook](18-operations-runbook.md) | Import specs, setup, event day, incidents |
| 19 | [Delivery Plan](19-delivery-plan.md) | Four-week milestones, test scenarios, decision log |

★ = highest correctness or privacy risk. Review these most carefully.

---

## The five things most worth knowing

If you read nothing else before touching code:

1. **There are three quantity views and mixing them up is the classic bug here.**
   On loan, awaiting EoD, still owed. Never display gross.
   → [04](04-quantity-semantics.md)

2. **A return records which check-out it repays.** Explicitly, in
   `ReturnAllocation`, at the moment of return. v1 guessed at read time and that was
   the source of its subtlest bugs. → [03](03-data-model.md), [04](04-quantity-semantics.md)

3. **State transitions re-read state inside the transaction.** Matching on an ID
   alone is not enough. Two people with stale screens is all it takes.
   → [05](05-state-machines.md)

4. **Phone numbers are not on the person row.** They live in a separate table and
   the only read path writes an audit row first. → [13](13-audit-and-privacy.md)

5. **The service layer is the security boundary.** Middleware checks authentication
   only; layout gating is a UX affordance. → [12](12-access-control.md)

---

## By question

| Question | Document |
|---|---|
| Why is availability not going up after a return? | [04](04-quantity-semantics.md) — Rule 1 |
| Why is someone still on the overdue list? | [04](04-quantity-semantics.md) — Rule 2, [09](09-flow-overdue.md) |
| How much can this person return? | [04](04-quantity-semantics.md) — the check-in cap |
| What happens when an EoD check fails? | [08](08-flow-eod-checks.md) |
| Who can see what? | [12](12-access-control.md) — the capability matrix |
| Can I add a phone number to this response? | [13](13-audit-and-privacy.md) — no |
| What is logged? | [13](13-audit-and-privacy.md) — the action taxonomy |
| What does the import file look like? | [18](18-operations-runbook.md) |
| What do I do when the app is down mid-event? | [18](18-operations-runbook.md) — incidents |
| What is being built when? | [19](19-delivery-plan.md) |
| Why was it done this way? | [19](19-delivery-plan.md) — the decision log |

---

## Conventions

- **FR-##** functional requirement, **NFR-##** non-functional, **A-##** assumption,
  **Q-##** open question, **D##** design decision, **R#** reconciliation check,
  **S##** test scenario. All defined in [02](02-requirements.md) and
  [19](19-delivery-plan.md).
- Each flow document ends with **"What must not happen"** — the invariants for that
  flow. Treat them as a review checklist.
- Design decisions cite the v1 failure they respond to. That history is in
  v1's project notes (`../v1-app`, not published) and is worth reading once.

## Keeping these current

A change to behaviour changes the document first, then the code. A document that
describes what the code used to do is worse than no document — the next person
believes it.
