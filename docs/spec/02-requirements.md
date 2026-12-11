# 02 — Requirements

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: transit (FR-80 to FR-86), groups (FR-70 to FR-77, now boxes), the Sheet mirror and most exports. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Every requirement is numbered and traceable. Flow documents cite the requirements
they satisfy; the verification sweep in [19-delivery-plan.md](19-delivery-plan.md)
checks that no requirement is orphaned and no flow invents scope.

**Priority key** — `MUST` the desk cannot open without it · `SHOULD` needed for the
event to run well · `COULD` valuable, first to be cut.

---

## Authentication and access

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-01 | MUST | Volunteers reach a landing page and sign in with Google. | [12](12-access-control.md) |
| FR-02 | MUST | Only allowlisted emails may sign in; the owner maintains the allowlist. | [12](12-access-control.md) |
| FR-03 | SHOULD | Allowlist entries are managed inside the app, not only by config. | [12](12-access-control.md) |
| FR-04 | MUST | Access is tiered: some users serve both gents and ladies, some only one. | [12](12-access-control.md) |
| FR-05 | MUST | A user may only see and act on transactions for people within their gender scope. | [12](12-access-control.md) |
| FR-06 | MUST | Transit tracking is restricted to users with both-gender access. | [11](archive/11-flow-transit.md) |

## Check-out

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-10 | MUST | The volunteer enters an SID and sees the person's name to confirm identity. | [06](06-flow-check-out.md) |
| FR-11 | MUST | An SID not in the directory is a hard block for a volunteer — that person cannot collect. | [06](06-flow-check-out.md) |
| FR-11a | MUST | An **admin or owner** may issue a temporary `T-` ID to somebody absent from the directory. It requires a phone, an email and a reason, is flagged wherever the person appears, and is listed for reconciliation. | [06](06-flow-check-out.md) |
| FR-12 | MUST | If the person has no phone number on record, the volunteer is prompted to add one. | [06](06-flow-check-out.md) |
| FR-13 | MUST | Phone entry accepts international numbers with a country code. | [06](06-flow-check-out.md) |
| FR-14 | MUST | If a phone number exists it is hidden by default, behind a "show number" action. | [13](13-audit-and-privacy.md) |
| FR-15 | MUST | An existing phone number can be corrected. | [06](06-flow-check-out.md) |
| FR-16 | MUST | Multiple items can be selected in one check-out, each with its own quantity. | [06](06-flow-check-out.md) |
| FR-17 | MUST | An expected return date is captured, defaulting to today. | [06](06-flow-check-out.md) |
| FR-18 | MUST | Submission is confirmed explicitly before anything is written. | [06](06-flow-check-out.md) |
| FR-19 | MUST | On success a pick-list appears showing each item, quantity and location, sorted by rack, then row, then box. | [06](06-flow-check-out.md) |
| FR-20 | MUST | The pick-list persists on screen so the volunteer can carry it while collecting. | [06](06-flow-check-out.md) |
| FR-21 | SHOULD | The pick-list is a checklist — each line can be ticked off as it is collected. | [06](06-flow-check-out.md) |
| FR-22 | MUST | Dismissing the pick-list confirms the items were handed over and closes the transaction. | [06](06-flow-check-out.md) |
| FR-23 | MUST | An item cannot be checked out beyond its available quantity. | [04](04-quantity-semantics.md) |

## Check-in

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-30 | MUST | The volunteer enters an SID and sees only the items that person currently has out. | [07](07-flow-check-in.md) |
| FR-31 | MUST | Multiple items and quantities can be returned in one transaction. | [07](07-flow-check-in.md) |
| FR-32 | MUST | A person can return **part** of what they took. | [07](07-flow-check-in.md) |
| FR-33 | MUST | The unreturned remainder stays outstanding and remains chaseable against its expected return date. | [09](09-flow-overdue.md) |
| FR-34 | MUST | A return can never exceed what **that person** still owes for that item. | [04](04-quantity-semantics.md) |
| FR-35 | MUST | On submission a drop-off list shows where each returned item belongs, sorted by location. | [07](07-flow-check-in.md) |
| FR-36 | MUST | Confirming the drop-off list closes the transaction. | [07](07-flow-check-in.md) |
| FR-37 | MUST | Someone may return items on behalf of another person. | [07](07-flow-check-in.md) |
| FR-38 | MUST | On-behalf returns can be found by searching SID, name, or prop/costume. | [07](07-flow-check-in.md) |
| FR-39 | MUST | The system records **who physically returned** the items, separately from whose loan it settles. | [07](07-flow-check-in.md) |
| FR-40 | MUST | Damaged items can be recorded as damaged at return. | [07](07-flow-check-in.md) |
| FR-41 | MUST | Lost items can be recorded as lost at return. | [07](07-flow-check-in.md) |
| FR-42 | MUST | Damage and loss are exportable to Excel. | [17](archive/17-backup-and-exports.md) |

## End-of-day checks

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-50 | MUST | A checker can walk the day's returns and verify each one. | [08](08-flow-eod-checks.md) |
| FR-51 | MUST | Verification shows both the total on record and the quantity returned that day. | [08](08-flow-eod-checks.md) |
| FR-52 | MUST | A failed check returns the item to "not checked in", so it is outstanding again. | [08](08-flow-eod-checks.md) |
| FR-53 | MUST | An item that fails its check can be flagged as overdue against its expected return date. | [09](09-flow-overdue.md) |
| FR-54 | MUST | Only returns still awaiting a check can be acted on — a verified or failed line cannot be re-decided by a stale screen. | [08](08-flow-eod-checks.md) |
| FR-55 | SHOULD | EoD access is a grantable permission, separate from the desk role. | [12](12-access-control.md) |

## Overdue

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-60 | MUST | The system lists individuals who have not returned items by their expected return date. | [09](09-flow-overdue.md) |
| FR-61 | MUST | The overdue list shows what is genuinely still owed, never the gross amount taken. | [04](04-quantity-semantics.md) |
| FR-62 | SHOULD | The overdue list supports contacting people — name plus an audited phone reveal. | [09](09-flow-overdue.md) |
| FR-63 | SHOULD | Upcoming returns (today, tomorrow, later) are visible alongside overdue ones. | [09](09-flow-overdue.md) |
| FR-64 | SHOULD | The overdue list is exportable. | [17](17-exports.md) |

## PNY groups

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-70 | MUST | Groups can be defined in advance with their required props and costumes. | [10](archive/10-flow-pny-groups.md) |
| FR-71 | MUST | Each group has one group lead, identified by SID. | [10](archive/10-flow-pny-groups.md) |
| FR-72 | MUST | On the day, entering the lead's SID loads the group's pre-planned list, skipping item selection. | [10](archive/10-flow-pny-groups.md) |
| FR-73 | MUST | The pre-planned list is confirmed and can be changed before submission. | [10](archive/10-flow-pny-groups.md) |
| FR-74 | MUST | After confirmation the flow continues exactly as a normal check-out. | [10](archive/10-flow-pny-groups.md) |
| FR-75 | MUST | The group lead holds the whole loan and is responsible for returning it. | [10](archive/10-flow-pny-groups.md) |
| FR-76 | MUST | Check-in works group-wise under the lead's SID. | [10](archive/10-flow-pny-groups.md) |
| FR-77 | SHOULD | Groups can be used to physically pack and organise items ahead of the day. | [10](archive/10-flow-pny-groups.md) |

## Transit tracking

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-80 | SHOULD | Stock movement is tracked between India, the US, London and Paris. | [11](archive/11-flow-transit.md) |
| FR-81 | SHOULD | Only three legs are tracked: arrival at London, London → Paris, and direct arrival in Paris. | [11](archive/11-flow-transit.md) |
| FR-82 | SHOULD | Both container and vehicle journeys are supported. | [11](archive/11-flow-transit.md) |
| FR-83 | SHOULD | Departures and arrivals are recorded per location with who confirmed them. | [11](archive/11-flow-transit.md) |
| FR-84 | MUST | Arrival in Paris triggers a receiving step: confirm the real count and assign rack, row and box. | [11](archive/11-flow-transit.md) |
| FR-85 | SHOULD | A discrepancy between expected and received quantity is flagged. | [11](archive/11-flow-transit.md) |
| FR-86 | COULD | The same model records the outbound journey after the event. | [11](archive/11-flow-transit.md) |

## Audit

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-90 | MUST | Every **completed** submission and every database change is logged. Abandoned forms are not — nothing was committed. | [13](13-audit-and-privacy.md) |
| FR-91 | MUST | Phone numbers are not fetched by default; a reveal is a separate, logged request. | [13](13-audit-and-privacy.md) |
| FR-92 | MUST | Transit confirmations are logged with who confirmed and what changed. | [11](archive/11-flow-transit.md) |
| FR-93 | MUST | Audit access is the highest access level and is invisible to everyone else. | [13](13-audit-and-privacy.md) |
| FR-96 | MUST | Every permission breach is logged — denied capability, out-of-scope lookup, refused sign-in. A `BOTH`-scoped user serving either gender is not a breach. | [13](13-audit-and-privacy.md) |
| FR-94 | MUST | Only the owner may grant audit access; no one else can, including other auditors. | [12](12-access-control.md) |
| FR-95 | MUST | The audit area offers an overview, the full data, and search. | [13](13-audit-and-privacy.md) |

## Dashboard

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-100 | MUST | A dashboard summarises the state of the event. | [14](14-ui-and-navigation.md) |
| FR-101 | MUST | The dashboard shows only what the viewer's role and gender scope permit. | [12](12-access-control.md) |
| FR-102 | MUST | Every summary figure is clickable and navigates to the filtered detail behind it. | [14](14-ui-and-navigation.md) |

## Data management and backup

| ID | Priority | Requirement | Spec |
|---|---|---|---|
| FR-110 | MUST | The person directory is imported from a supplied file. | [18](18-operations-runbook.md) |
| FR-111 | MUST | The item catalogue is imported from a supplied file. | [18](18-operations-runbook.md) |
| FR-112 | MUST | Re-importing an updated file is idempotent and does not orphan existing loans. | [18](18-operations-runbook.md) |
| FR-113 | MUST | A Google Sheet mirror of the data is maintained on a schedule. | [17](archive/17-backup-and-exports.md) |
| FR-114 | MUST | An Excel export can be taken on demand. | [17](archive/17-backup-and-exports.md) |
| FR-115 | MUST | The backup is complete enough to run the desk from if the app is unavailable. | [18](18-operations-runbook.md) |
| FR-116 | SHOULD | Items can be created and edited in the app, not only by import. | [14](14-ui-and-navigation.md) |

---

## Non-functional requirements

| ID | Requirement | Notes |
|---|---|---|
| NFR-01 | Mobile-first. Every screen is usable one-handed on a phone; laptop is secondary. | Bottom nav on mobile, sidebar on desktop |
| NFR-02 | A check-out completes in under a minute for a practised volunteer. | Drives field count and default values |
| NFR-03 | Tap targets ≥ 44 px; no interaction depends on hover. | Gloved, hurried, outdoor use |
| NFR-04 | The app is online-only. A lost connection produces a loud, unambiguous failure — never a silent one. | See [16](16-architecture.md) |
| NFR-05 | Concurrent desks cannot oversell stock. | Row locks inside a transaction |
| NFR-06 | A repeated submission (double-tap, retry) must not double-book. | Idempotency key per submit |
| NFR-07 | An un-audited mutation must not be representable. | Audit row written in the same transaction |
| NFR-08 | Phone numbers are excluded from default queries at the data-access layer, not just hidden in the UI. | See [13](13-audit-and-privacy.md) |
| NFR-09 | Role and gender checks are enforced server-side. Client-side gating is presentation only. | See [12](12-access-control.md) |
| NFR-10 | Readable outdoors: high contrast, no reliance on colour alone to convey state. | |
| NFR-11 | Every list has a defined empty, loading and error state. | |
| NFR-12 | Dates are handled in a single fixed event timezone (Europe/Paris) to avoid off-by-one on "today". | |

---

## Assumptions

Recorded where the brief was silent. Each should be confirmed before the relevant
build week. **A-03 to A-06 were confirmed by the owner on 2026-08-09** and are now
settled policy rather than assumptions.

| ID | Assumption |
|---|---|
| A-01 | The supplied directory includes gender for every person, since gender scoping depends on it. A person with no gender cannot be served by a scoped volunteer. |
| A-02 | SIDs are stable and unique, and are the identifier individuals can reliably state at the desk. |
| A-03 | ✅ Damaged and lost units **settle the loan** — the person no longer owes them — but do not return to available stock. |
| A-04 | ✅ A lost unit does not reduce the item's recorded total quantity; it is tracked as a separate written-off count so the original total stays auditable. |
| A-05 | ✅ Damaged units are held out of circulation. If some damage is cosmetic and the item is still usable, an admin returns it to stock via `item.adjustStock`. |
| A-06 | ✅ Only `qtyGood` needs physical EoD verification. Damaged and lost declarations pass the check automatically but appear on the checker's list for awareness. |
| A-07 | An expected return date applies per check-out line, so one transaction may mix dates. The default is today for all lines. |
| A-08 | The item catalogue is shared across genders; items are not gender-tagged. |
| A-09 | A group lead must themselves be in the directory. Their group's loan is recorded against their SID. |
| A-10 | USA → London needs no separate tracking; those items are recorded on arrival at London. |
| A-11 | India → Paris direct shipments are recorded only on arrival in Paris. |
| A-12 | The event operates in a single timezone, Europe/Paris. |
| A-13 | The Google Sheet mirror is one-way (app → Sheet). Edits made in the Sheet are not read back. |

---

## Open questions

### Still open

| ID | Question | Needed by |
|---|---|---|
| Q-01 | Event start and end dates. **PNY day confirmed by the owner on 2026-08-16: Saturday 5 September 2026.** The surrounding event dates are still to come. | Open |
| Q-02 | The full role roster — email, role and gender scope per person. Owner confirmed as `owner@example.com`; the rest to follow. | Week 1 (end) |
| Q-04 | Should a damaged item be attributable to the person who returned it, for follow-up? The data is already recorded; this is about whether it is surfaced and chased. | Week 2 |

> **Correction.** An earlier version of Q-01 said the app "reads dates from
> `AppSetting`, so confirming later is a settings change, not a deploy". There is
> no `AppSetting` model and nothing in the code reads an event date. The claim
> was aspirational and is withdrawn.
>
> Nothing depends on it. "Today" is computed per request from the server clock in
> Europe/Paris ([docs/16](16-architecture.md)), due dates are chosen per
> check-out at the desk, and a group is detected from its lead's SID rather than
> from the date — so PNY day works on whatever day it falls. The owner decided on
> 2026-08-16 not to build event-date settings, on the grounds that nothing is
> broken without them.

### Resolved — owner, 2026-08-16

| ID | Question | Decision |
|---|---|---|
| Q-01 (part) | Which day is PNY? | **Saturday 5 September 2026.** No code change needed — group detection is by lead SID, not by date |

### Resolved — owner, 2026-08-09

| ID | Question | Decision |
|---|---|---|
| Q-03 | Is the EoD check a daily sweep or continuous? | **Live queue, cleared daily.** Returns enter the queue immediately and are verified whenever; anything unchecked for over a day is flagged. See [08](08-flow-eod-checks.md) |
| Q-05 | Can a group lead be changed after allocations are set? | **Before collection only.** The lead is freely editable while the group is a plan; once they have collected, the loan is theirs and the lead is fixed. See [10](archive/10-flow-pny-groups.md) |
| Q-06 | Is there a retention date for personal data? | **No scheduled purge.** The owner triggers it manually. See [13](13-audit-and-privacy.md) |
| Q-07 | Confirm the damage/loss stock rules (A-03 to A-06). | **Confirmed as specified.** Loan settles; damaged and lost both leave available stock; recorded total unchanged |
| Q-08 | Do items already carry printed `P-000` / `C-000` codes? | **Codes are known but not printed.** The catalogue import supplies them and the app preserves them verbatim — it does not renumber. **No scanning, no barcodes, no QR** — typed entry only, confirmed twice |
