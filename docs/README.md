# Documentation Index

Documentation for the PNY Inventory App, the props and costumes desk for the
Paris Community Festival.

| Folder or file | What it is |
|---|---|
| [invariants.md](invariants.md) | **Start here.** The rules the code must keep, each with the bug behind it |
| [revamp/](revamp/requirements.md) | The specification of the app as built (August 2026 revamp) |
| [spec/](spec/01-overview.md) | The original pre-event specification, 01 to 19; detailed, partly superseded |
| [spec/archive/](spec/archive/README.md) | Specified, then replaced or removed |
| [retrospective.md](retrospective.md) | What worked, what broke, what I would change |
| [screenshots/](screenshots/) | Images used by the README, synthetic data only |

Where the code and a document disagree, one of them is a bug.

---

## What was actually built

The numbered documents in `spec/` are the specification written before the
event. The app that ran at the event, after the reset of 2026-08-23, does
this:

| Area | Screens | Notes |
|---|---|---|
| Desk | SID lookup, person, collect, return | Box-level for props, item-level for costumes (invariant 13c) |
| Still owed | List with SID and name filters; Excel export | The overdue flow ([09](spec/09-flow-overdue.md)); export in [17](spec/17-exports.md) |
| End-of-day checks | Verification queue | All-or-nothing per line ([08](spec/08-flow-eod-checks.md)) |
| Packing | Box list, pack a box | Packing is a record, never a gate (invariants 13d to 13f) |
| Setup | Boxes, costumes and bags, stock, directory import, temporary IDs | Groups were replaced by boxes |
| People and access | Directory search, user administration | Roles and gender scope ([12](spec/12-access-control.md)) |
| Audit | Owner and auditor log | 404 to everyone else (invariant 19) |

The August revamp that produced this app has its own short specification:
[revamp/requirements.md](revamp/requirements.md) and
[revamp/architecture.md](revamp/architecture.md). Where they and the older
documents below disagree, the revamp documents win.

**Specified but not built, or removed:** international transit and Paris
receiving, the Google Sheet backup mirror, reconciliation, the dashboard,
damage and loss exports, and the bulk contact export. Their documents are in
[archive/](spec/archive/README.md); documents that still mention them carry a
status note at the top.

---

## Reading order

**New to the project?** Read 01, then 04, then whichever flow you are working on.

| # | Document | What it covers |
|---|---|---|
| 01 | [Overview](spec/01-overview.md) | The event, the two products, scope, glossary, v1 background |
| 02 | [Requirements](spec/02-requirements.md) | Numbered FR / NFR, assumptions, open questions |
| 03 | [Data Model](spec/03-data-model.md) | ERD, every table and column, enums, identifiers |
| 04 | [Quantity Semantics](spec/04-quantity-semantics.md) | ★ The three views, FIFO allocation, worked examples |
| 05 | [State Machines](spec/05-state-machines.md) | Lifecycles, transitions, guards |
| 06 | [Flow: Check-out](spec/06-flow-check-out.md) | SID → identity → items → date → pick-list |
| 07 | [Flow: Check-in](spec/07-flow-check-in.md) | Returns, partial, on-behalf, damage and loss |
| 08 | [Flow: EoD Checks](spec/08-flow-eod-checks.md) | ★ Verification, failure reversal, guards |
| 09 | [Flow: Overdue](spec/09-flow-overdue.md) | Who has not returned, chasing |
| 12 | [Access Control](spec/12-access-control.md) | ★ Roles × gender scope, auth, enforcement |
| 13 | [Audit and Privacy](spec/13-audit-and-privacy.md) | ★ Audit log, phone policy, data protection |
| 14 | [UI and Navigation](spec/14-ui-and-navigation.md) | IA, mobile patterns, dashboard, design system |
| 15 | [API Operations](spec/15-api-operations.md) | Every operation, its capability and audit event |
| 16 | [Architecture](spec/16-architecture.md) | Stack, concurrency, environments, deployment |
| 17 | [Exports](spec/17-exports.md) | The still-owed export: contents, access, logging |
| 18 | [Operations Runbook](spec/18-operations-runbook.md) | Import specs, setup, event day, incidents |
| 19 | [Delivery Plan](spec/19-delivery-plan.md) | Four-week milestones, test scenarios, decision log |

★ = highest correctness or privacy risk. Review these most carefully.

---

## The five things most worth knowing

If you read nothing else before touching code:

1. **There are three quantity views and mixing them up is the classic bug here.**
   On loan, awaiting EoD, still owed. Never display gross.
   → [04](spec/04-quantity-semantics.md)

2. **A return records which check-out it repays.** Explicitly, in
   `ReturnAllocation`, at the moment of return. v1 guessed at read time and that was
   the source of its subtlest bugs. → [03](spec/03-data-model.md), [04](spec/04-quantity-semantics.md)

3. **State transitions re-read state inside the transaction.** Matching on an ID
   alone is not enough. Two people with stale screens is all it takes.
   → [05](spec/05-state-machines.md)

4. **Phone numbers are not on the person row.** They live in a separate table.
   Reading one is not audited; changing one is (invariant 15). → [13](spec/13-audit-and-privacy.md)

5. **The service layer is the security boundary.** Middleware checks authentication
   only; layout gating is a UX affordance. → [12](spec/12-access-control.md)

---

## By question

| Question | Document |
|---|---|
| Why is availability not going up after a return? | [04](spec/04-quantity-semantics.md) — Rule 1 |
| Why is someone still on the overdue list? | [04](spec/04-quantity-semantics.md) — Rule 2, [09](spec/09-flow-overdue.md) |
| How much can this person return? | [04](spec/04-quantity-semantics.md) — the check-in cap |
| What happens when an EoD check fails? | [08](spec/08-flow-eod-checks.md) |
| Who can see what? | [12](spec/12-access-control.md) — the capability matrix |
| Can I add a phone number to this response? | [13](spec/13-audit-and-privacy.md) — no |
| What is logged? | [13](spec/13-audit-and-privacy.md) — the action taxonomy |
| What does the import file look like? | [18](spec/18-operations-runbook.md) |
| What do I do when the app is down mid-event? | [18](spec/18-operations-runbook.md) — incidents |
| What is being built when? | [19](spec/19-delivery-plan.md) |
| Why was it done this way? | [19](spec/19-delivery-plan.md) — the decision log |

---

## Conventions

- **FR-##** functional requirement, **NFR-##** non-functional, **A-##** assumption,
  **Q-##** open question, **D##** design decision, **R#** reconciliation check,
  **S##** test scenario. All defined in [02](spec/02-requirements.md) and
  [19](spec/19-delivery-plan.md).
- Each flow document ends with **"What must not happen"** — the invariants for that
  flow. Treat them as a review checklist.
- Design decisions cite the v1 failure they respond to. That history is in
  v1's project notes (`../v1-app`, not published) and is worth reading once.

## Keeping these current

A change to behaviour changes the document first, then the code. A document that
describes what the code used to do is worse than no document — the next person
believes it.
