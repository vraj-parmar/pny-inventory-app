# 19 — Delivery Plan

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: the transit, backup and reconciliation milestones. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Four weeks from 2026-08-09 to a working app in volunteers' hands. Dates below are
indicative until Q-01 confirms the event schedule.

---

## Priority order

If everything slips, this is the order that survives:

```
check-out → check-in → EoD → overdue → everything else
```

The desk cannot open without the first three. **Transit tracking beyond receiving is
the designated cut line** — it is scheduled last, and cutting it costs an
after-the-fact record rather than the event.

---

## Week 1 — Foundation and receiving (10–16 Aug)

Nothing user-facing ships this week except receiving. That is intentional: every
later week depends on the schema and the permission layer being right.

| # | Deliverable |
|---|---|
| 1.1 | Scaffold: Next.js 15, TypeScript strict, Tailwind, Vercel project, Neon with pooling |
| 1.2 | Prisma schema and first migration ([03](03-data-model.md)); audit grants applied by migration |
| 1.3 | Auth.js with Google, database sessions, DB-backed allowlist ([12](12-access-control.md)) |
| 1.4 | Service layer skeleton: capability assertion, gender scoping, Zod boundary, **audit-in-transaction helper with the payload as a required argument** |
| 1.5 | App shell: bottom nav on mobile, sidebar on desktop, role-driven navigation |
| 1.6 | Directory and catalogue import, idempotent, dry-run first ([18](18-operations-runbook.md)) |
| 1.7 | Item and person admin screens |
| 1.8 | **Paris receiving** — confirm arrivals, count, assign rack/row/box (FR-84) |
| 1.9 | Seed script with a sample directory and catalogue |

**Publish the import file specs on day 2**, before anything else in this list is
finished. The files are prepared by other people, in parallel, and are the one
dependency the schedule cannot absorb slipping.

**Exit criteria:** a user signs in, is refused what their role forbids, an import
runs twice with identical results, and an item can be received into a location.

---

## Week 2 — The desk (17–23 Aug)

The two screens the event actually runs on.

| # | Deliverable |
|---|---|
| 2.1 | Check-out: SID lookup with hard block, identity confirmation |
| 2.2 | Phone handling: `hasPhone` boolean, audited reveal, add with country code, correct |
| 2.3 | Item selection: search, multi-item, quantity steppers capped at availability |
| 2.4 | Expected return date, default today |
| 2.5 | Confirm → `AWAITING_HANDOVER` under row locks, with `requestId` idempotency |
| 2.6 | **Pick-list checklist** — persistent, location-sorted, tickable, survives refresh |
| 2.7 | Check-in: outstanding per SID by **still owed**, capped per person |
| 2.8 | Partial returns with **FIFO `ReturnAllocation`** |
| 2.9 | Damage and loss capture, one return line per condition |
| 2.10 | Drop-off list, mirroring the pick-list |
| 2.11 | Offline detection: banner, disabled actions, no silent failures |

**Exit criteria:** worked examples 1, 2, 4, 5 and 6 from
[04](04-quantity-semantics.md) reproduce exactly, on a phone, against a real
database.

---

## Week 3 — Verification, groups, dashboard (24–30 Aug)

| # | Deliverable |
|---|---|
| 3.1 | On-behalf returns: search by SID, name or item; record who returned |
| 3.2 | EoD queue grouped by location, showing returned-today and total-on-record |
| 3.3 | EoD verify and fail, **with the state guards**; failure reverses allocations |
| 3.4 | Overdue and upcoming, by still owed, with filters and per-person audited reveal |
| 3.5 | Log-return shortcut from the overdue list |
| 3.6 | PNY groups: definition, allocations, bulk import, feasibility warnings |
| 3.7 | Group packing view, grouped by location |
| 3.8 | Group check-out: lead SID detection, prefill, edits, then the ordinary flow |
| 3.9 | Dashboard: role-scoped tiles, every figure clickable |
| 3.10 | Reconciliation job R1–R8, surfaced on the dashboard |

**Exit criteria:** worked example 3 reproduces — a failed EoD check reopens the loan
and it reappears as overdue immediately.

---

## Week 4 — Audit, backup, transit, rehearsal (31 Aug–6 Sep)

| # | Deliverable |
|---|---|
| 4.1 | Audit UI: overview, searchable table, export. **404 for non-auditors** |
| 4.2 | Owner-only auditor granting |
| 4.3 | Google Sheet mirror on a 2-hourly cron, freshness on the dashboard |
| 4.4 | Exports: damage/loss, overdue, inventory, transactions, owner-only contact |
| 4.5 | Full transit: shipments, manifests, departure/arrival with undo, discrepancies |
| 4.6 | Transit board with stat tiles and search |
| 4.7 | **Volunteer dry run** with real phones and real people |
| 4.8 | **Restore rehearsal** — run three transactions from the Sheet, re-enter, reconcile |
| 4.9 | Fixes from 4.7 and 4.8 |
| 4.10 | Runbook finalised, go-live checklist completed |

4.7 and 4.8 are **not optional**. A dry run with real volunteers finds things no test
does, and a backup that has never been restored from is a hypothesis.

If the week is short, cut in this order: 4.6, then 4.5, then 4.4's non-required
exports. Never cut 4.7 or 4.8.

---

## Testing strategy

Weighted toward the arithmetic, because that is where the bugs live.

| Layer | Coverage |
|---|---|
| **Unit** | Quantity formulas, FIFO allocation, location composition, phone normalisation, date handling in Europe/Paris |
| **Integration** | Every service operation against a real Postgres — including permission denials |
| **Scenario** | The table below, as end-to-end database tests with seeded fixtures |
| **Permission matrix** | Every capability × role × scope asserted **at the service layer**, not through the UI |
| **Concurrency** | Parallel check-outs of the last unit; parallel EoD decisions on one line |
| **Manual** | The dry run and the restore rehearsal |

No end-to-end browser suite. In four weeks it would consume the time that scenario
tests and a real dry run use far better.

---

## Test scenarios

These mirror the worked examples in
[04-quantity-semantics.md](04-quantity-semantics.md) and **must produce the same
numbers**. Divergence means one of the two documents is wrong.

| # | Scenario | Asserts |
|---|---|---|
| S1 | Full cycle: take 4, return 4, verify | Still owed hits 0 at return; available only recovers at verification |
| S2 | Partial return with FIFO spill across two due dates | Remainder sits on the **later** date; not overdue on the earlier one |
| S3 | Failed EoD check | Allocations reversed not deleted; loan reopens; overdue immediately; availability unchanged |
| S4 | Mixed good / damaged / lost | All settle the loan; damaged and lost never return to stock; `total = available + onLoan + damaged + lost` |
| S5 | Multi-holder cap | Holder B cannot return more than their own share — **the v1 server bug** |
| S6a | Same `requestId` twice | Second returns the first result; nothing double-allocated |
| S6b | Second return while the first is pending | Refused — cap is already 0 |
| S7 | On-behalf return | Loan owner settled; returner recorded; returner owes nothing |
| S8 | Stale EoD screen re-deciding a line | Refused, naming who decided it and when |
| S9 | Concurrent check-out of the last unit | Exactly one succeeds; the other gets `INSUFFICIENT_STOCK` |
| S10 | Scoped volunteer looks up an out-of-scope SID | Identical response to not-found; no name read |
| S11 | Admin attempts `user.grantAuditor` | Refused and audited |
| S12 | Re-import an updated directory | Idempotent; no loan orphaned; nobody deleted |
| S13 | Group lead collects, then partially returns | Loan sits with the lead; remainder overdue under the lead |
| S14 | Receive fewer than expected | Note required; discrepancy visible |
| S15 | Undo arrival after receiving | Refused — `RECEIVED` is terminal |
| S16 | Deactivated user's next request | Refused immediately |

---

## Verification sweep

Run before implementation is called done.

| Check | Method |
|---|---|
| **Traceability** | Every FR in [02](02-requirements.md) appears in at least one flow doc; every flow doc cites requirements. No orphans either way |
| **Worked examples** | S1–S16 produce the numbers in [04](04-quantity-semantics.md) |
| **v1 regression sweep** | Every entry in v1's operational notes is either structurally prevented or accepted with a reason below |
| **Permission matrix** | Every operation in [15](15-api-operations.md) has a capability in [12](12-access-control.md). No blank cells |
| **Privacy sweep** | No screen or payload exposes a phone number outside the audited reveal; the Sheet mirror contains none |

---

## Decision log

| # | Decision | Rationale |
|---|---|---|
| D1 | Explicit `ReturnAllocation` linking returns to check-outs | v1 inferred this at read time; the source of its subtlest bugs |
| D2 | Three named quantity views, defined once | v1 derived availability three ways and displayed gross as outstanding |
| D3 | Check-in capped per person, both ends | v1's server capped per item — a live bug |
| D4 | EoD as a guarded state machine, terminal states | v1 could approve-then-reject and silently undo a verified return |
| D5 | Row locks, idempotency keys, audit-in-transaction | Replaces v1's global Apps Script lock; makes un-audited mutation unrepresentable |
| D6 | RBAC = hierarchical role × orthogonal gender scope | Folding gender into roles doubles them and guarantees an omission |
| D7 | Phone numbers in a separate table, audited reveal only | Makes the policy structural rather than a UI discipline |
| D8 | Online-only with a documented degraded mode | An offline queue over shared stock means sync conflicts and overselling |
| D9 | Shipments carry quantities | v1's per-item booleans could not represent a split consignment |
| D10 | Location as three columns, composed in code | A v1 sheet formula went stale and lied about 76 rows |
| D11 | Item code separate from the primary key | Human identifiers get corrected; primary keys should not |
| D12 | Supplied directory authoritative; unknown SID is a hard block | Owner's decision. The desk is the worst place to invent person records |
| D12a | **Amended 2026-08-20, owner.** An admin or owner may issue a temporary `T-` ID | The block moved rather than lifted. A volunteer still cannot, and the exception demands MORE identifying detail than the ordinary path — phone, email and a written reason — because a temporary person is chaseable only if somebody took their details. Flagged on every surface, marked in the offline fallback, and listed for reconciliation, so D12's actual concern — a record nobody can match to the roster afterwards — is answered rather than ignored |

### Accepted trade-offs

| Trade-off | Consequence | Why accepted |
|---|---|---|
| Full transit built last | Lands after most inbound shipping | Owner's call. Receiving — the urgent part — is pulled to week 1; full tracking still serves the outbound journey |
| No offline writes | Desk stops if connectivity drops | Correctness over availability, with a documented paper fallback |
| No scanning | Typed SIDs and item codes | Owner's call. No label printing or hardware dependency |
| Counters denormalised on `CheckoutLine` | Derived data can drift | Makes every quantity an O(1) read; reconciliation R1–R8 catches drift |
| `personId` denormalised on `CheckoutLine` | Must be kept consistent | The hottest query in the app; R7 verifies it |
| No end-to-end browser suite | Less regression safety on the UI | Four weeks. Scenario tests plus a real dry run buy more |
| No custom telemetry pipeline | No usage dashboard | The audit log already answers who did what |
| Individual portal parked | Individuals cannot self-serve | Owner's decision; the data model does not foreclose it |
