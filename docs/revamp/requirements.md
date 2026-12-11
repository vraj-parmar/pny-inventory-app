---
title: "PNY Inventory — check-in/out revamp"
status: draft
created: 2026-08-23
updated: 2026-08-23
---

# PRD: PNY Inventory — check-in/out revamp

## 0. Document Purpose

Defines **what** the revamped app must do and **why**, for a live production
system. Architecture and schema follow separately.

**The deadline is Wednesday 2 September 2026 — Procession Day — which is 10 days
from this draft, not the 13 previously assumed.** Parade Day follows on
Saturday 5 September. Procession Day comes first; earlier planning had them the other
way round. Collection begins days before each, so the usable date is earlier
still.

This is a **reduction as much as an addition**. Roughly as much is being deleted
— transit, end-of-day verification, categories, nearly all audit — as is being
built. The deletions are load-bearing: they are what makes the remainder fast
enough and simple enough to be usable by an untrained volunteer on a phone.

The existing specification in `docs/` and the invariants in [`docs/invariants.md`](../invariants.md) remain
authoritative for everything this document does not change.

---

## 1. Vision

**A volunteer who has never seen the app hands the right box and the right
costumes to the right person in under thirty seconds, on their own phone, in a
tent, with a queue behind them.**

Everything else serves that. The app already knows what each person is owed; the
job is to say so instantly and get out of the way.

---

## 2. Target User

Three tiers, and only the first is under time pressure.

**Front desk volunteer** — whoever turns up on the day. Gender-scoped: serves
gents or ladies, not both. Untrained, standing, holding a box, on their own
phone, on tent wifi, in daylight. **This user cannot be asked to remember
anything.**

**Admin** — organising team. Loads allocations, runs packing, fixes mistakes.
Works ahead of the day and under different pressure: volume, not latency.

**Owner** — everything, including the phone-reveal audit.

### 2.1 Jobs To Be Done

- When somebody reaches my desk, I want to know immediately what they are owed,
  **so I can hand it over without asking them questions they cannot answer.**
- When allocations change the night before, I want to correct hundreds of rows
  in minutes, **so the desk is not working from a stale list.**
- When I am packing boxes days ahead, I want to know exactly what goes in each
  one, **so nothing is discovered missing at the desk.**
- When the event is over, I want to know who still has what, **so I can chase
  the right people.**

### 2.2 Non-Users (v1)

- **The collectors themselves.** No self-service; everything goes through a desk.
- **Anyone off-site.** No public or read-only external view.

### 2.3 Key User Journeys

**UJ-1 — Ramesh, group lead, collecting for two events at once.**
Ramesh (SID 99026) reaches the desk four days before Parade Day. The volunteer
types his SID. The screen shows his name and, grouped by event: *Parade Day —
Box #12, his group's props, 8 items*, and *his own costumes: 1A1 ×1, 1A3 ×1*;
*Procession Day — Box #20 and two more costumes*. He wants everything now, so the
volunteer ticks it all. The pick-list says **"Collect Box #12"** for the props,
and for each costume says which bag to open — *1A1 → Bag 1*. Two taps and a
confirmation.

**UJ-2 — Priya, collecting only her costume, three days early.**
Priya is not a lead. Her SID shows *Parade Day — 5A2 Dance/Drama Old Kedyia
Style 2 ×1*, and beside it *Bag 8D*, so the volunteer knows where to look. She is
early, and nothing about that matters — the app never filtered by date. She also
asks for an extra dupatta, for no event at all; the volunteer searches the
catalogue and adds it. It was on no list and the app does not object.

**UJ-3 — Anjali, admin, re-pasting costume allocations at 11pm.**
The costume team has reassigned 200 people's costumes. Anjali copies the
columns out of the spreadsheet, pastes them into the app, and sees *"180
unchanged, 20 changed, 3 new, 0 errors"* with the twenty changes listed. She
applies. The whole thing takes under a minute, and she can see exactly what she
changed before committing to it.

**UJ-4 — the packing team, three days out.**
They work through a list of what goes in each box, ticking items as they go in.
A box short of its plan is flagged while they are standing next to the shelf,
which is the only cheap moment to find out.

**UJ-5 — Ramesh returns, a week later.**
His SID shows everything still out, across both events. The volunteer ticks what
came back and confirms. There is no second verification step: what is handed
back is back, and available again immediately.

---

## 3. Glossary

| Term | Meaning |
|---|---|
| **member directory** | The authoritative directory of people. Renamed from "people in directory"; unchanged in behaviour |
| **SID** | A person's member ID. The only way to look someone up |
| **Event** | A day things are handed out — Parade Day, Procession Day. Extensible |
| **Group** | A set of people whose props are handled together, led by one person identified by SID |
| **Box** | Props for one group, one event, prep-packed and **allocated to the group lead**. The unit that is collected. Labelled `Box #12` |
| **Bag** | **Storage only.** Holds costumes, belongs to nobody, is never collected. Tells the desk where an allocated costume lives. Labelled `1`, `7A`, `8D` |
| **Item id** | The team's own identifier — `1A1`, `5A2` — and the only one the app shows |
| **Costume allocation** | Which costume ids a given SID is due, for an event |
| **Out** | Units a person holds and has not returned. The only quantity view |
| **Available** | `totalQty − out − damaged − lost` |

---

## 4. Features

### 4.1 Events

- **FR-1** An event has a name and a date, and can be created, renamed and
  retired by an admin **without a code change or deploy**. Two exist today —
  **Procession Day, Wed 2 Sep 2026** and **Parade Day, Sat 5 Sep 2026** — and
  more will be added.
- **FR-2** **The return-by date IS the event date.** Everything is handed back
  at the end of the event day, so one date serves both purposes and there is no
  second date to set, store or get wrong.
- **FR-3** The event date sets the return deadline and orders how things are
  displayed. It **never filters what a person can collect**. People collect days
  early, on the day, or late; filtering by date would hide a real entitlement.
- **FR-4** Retiring an event hides it from new work while leaving its history
  readable.

### 4.2 Boxes — the unit of collection

- **FR-5** A **box** holds **props** and is **allocated to one person** — the
  group lead — for one event. The lead collects it on behalf of their group.
- **FR-6** A box is prep-packed before the event so handover is fast.
- **FR-7** A box's label is what the team says out loud — `Box #12` — and is
  what the desk shows first.
- **FR-8** A group may need several boxes for one event; each is its own box
  with its own label.
- **FR-9** A box's **contents are known**: which items, how many. At collection
  they expand into per-item lines, so availability and returns work exactly as
  if the props had been picked individually.
- **FR-10** A box's contents are visible wherever it appears — packing, desk,
  pick-list.
- **FR-11** **A box can be collected once.** It is one physical object; two
  desks must not both record handing out Box #12. A second attempt is refused,
  naming who holds it. *(Raised by the 1000+ / multi-desk answer.)*

### 4.2a Bags — storage, not allocation

- **FR-11a** A **bag holds costumes and belongs to nobody.** It is an
  organisational store, not something anybody collects. Bags are never handed
  over, never charged to a person, and have no owner, no event and no packing
  step.
- **FR-11b** **Costumes are allocated to individual people**, by item id. The
  bag exists so the desk can be told *where to find* an allocated costume.
- **FR-11c** **Inventory is tracked on the item id, never on the bag.** A single
  costume id may sit in several bags at once; bag quantities describe how the
  store is arranged, not how much exists.
- **FR-11d** A bag's label is a bare alphanumeric — `1`, `7A`, `8D` — unique on
  its own. The colour in the source sheet is an artefact of that sheet and forms
  no part of the label.
- **FR-11e** Bag contents are supplied as trusted data — bag, item id, item,
  quantity — and are neither verified nor tick-packed by the app.

### 4.2b Item identity

- **FR-11f** **Props keep `P-nnn`.** That catalogue is real and in use, and its
  codes stay exactly as they are.
- **FR-11g** **Costumes use the team's own id** — `1A1`, `5A2` — which becomes
  the code the app stores, imports and displays for costumes. The two schemes
  coexist: an item's code is whatever its own world calls it.
- **FR-11h** **Stock has no status.** Everything in the catalogue is present by
  the event. Nothing tracks ordered, pending or expected, and the source sheet's
  `Ordered` marking is not imported.
- **FR-11i** **There is no location of any kind.** All stock is in Paris.
  `Item.origin` and the `Location` enum go with the shelf position. Props are
  found by their box, costumes by their bag.
- **FR-11j** A **costume allocation** is `SID + event + costume id`. A person has
  **at most one costume per event**; re-importing them for the same event
  replaces it. This bounds the allocation only — they may still take out as many
  extra items as they ask for.
- **FR-11k** The costume inventory import reads exactly four columns:
  **Bag Number, costume ID, Description, Quantity.** Everything else in the
  source sheet — allocation role, colour, packed counts, comments, photos,
  progress — is ignored.

### 4.3 Allocation and bulk change

- **FR-13** Admins assign items to containers, and containers to groups and
  people, by **pasting columns from a spreadsheet**.
- **FR-14** A paste shows a **diff before it applies** — how many rows are new,
  changed, unchanged, and in error — with the changes listed.
- **FR-15** Applying is **idempotent**: pasting the same content twice changes
  nothing the second time.
- **FR-16** A paste **never deletes** what it does not mention.
- **FR-17** Structural problems in a row that is **meant to be imported** are
  errors and block the apply: unknown event, unknown item code, unknown or
  inactive SID, a quantity that is not a positive integer.
- **FR-17a** **An incomplete row is skipped, not fatal.** The source sheets are
  live working documents: most rows currently have no id and no bag, and the id
  column carries `#VALUE!` and `#REF!` formula errors. A row without an id is
  reported as skipped and the rest of the file still applies. Blocking on them
  would make the importer unusable against the data that actually exists.
- **FR-17b** **Quantity is read from the `Quantity` column** and no other. The
  sheet also carries `Quantity allocated`, `Quantity Packed`, `Remaining` and
  `qty check`, which disagree with each other; only `Quantity` is authoritative.
- **FR-17c** A **duplicate item id** within a file is reported. The live sheet
  already has `4D2` against two different costumes.
- **FR-18** Judgement problems are **warnings and never block**: more planned
  than exists in stock, a container label reused, a group whose lead differs
  from the file.
- **FR-19** A paste never invents an event. An unrecognised event name is an
  error naming the valid ones.

### 4.4 Packing — boxes only

- **FR-20** The packing view lists what belongs in each **box** and lets the
  packer tick items off as they physically go in.
- **FR-21** A box whose packed contents differ from its plan is flagged **while
  packing**, not at the desk.
- **FR-22** Packing **moves no stock**. A packed box is still available to lend
  until it is actually collected.
- **FR-23** Packing is organised **by box**. **Bags are never packed** — their
  contents are trusted data (FR-11e).

### 4.5 Check-out — the desk

- **FR-24** A volunteer enters a **SID and nothing else** to see what that person
  is owed.
- **FR-25** Entitlements are shown **grouped by event, across all events at
  once**, each container tickable. No event selector, no mode to enter.
- **FR-26** Container contents are collapsed by default and expandable. The
  volunteer hands over a box, not eleven props.
- **FR-27** **Extra items can always be added**, from the full catalogue, whether
  or not the person has any allocation at all.
- **FR-28** A person with **no allocation can still collect** — the flow degrades
  to plain item selection.
- **FR-28a** A collection may have **no event at all**. Somebody asking for a
  costume or prop outside Procession Day and Parade Day is an ordinary case, not
  an exception: event is optional on every collection, and an item taken without
  one simply has no event return date.
- **FR-28b** For each allocated costume the desk is told **which bag to open**.
  Where a costume id sits in more than one bag, all of them are shown.
- **FR-29** Someone may collect **on behalf of another person**. The items are
  charged to the **owner**, never the collector, so the return list stays true.
- **FR-30** The pick-list is a list of **container labels** — "Collect Box #12,
  Bag #16B" — with contents expandable for checking. Loose extra items are
  listed separately by code; there is no shelf-walking order to fall back on
  (FR-47).
- **FR-31** Return dates come from each item's event. **The desk never sees a
  date picker.**
- **FR-32** Stock commits when the volunteer confirms, not when items physically
  change hands. *(Unchanged; invariant 13.)*
- **FR-33** A submission is **idempotent** — a retry on bad wifi returns the
  original transaction rather than issuing twice.

### 4.6 Check-in

- **FR-34** A SID shows everything that person holds, across all events.
- **FR-35** The volunteer ticks what has come back and confirms. **There is no
  verification step**; returned stock is available again immediately.
- **FR-36** Partial returns are normal — someone may hand back four of six.
- **FR-37** A person may return **on behalf of** somebody else.
- **FR-38** A return can never exceed what that person actually holds, enforced
  on the server.

### 4.7 Returns and chasing

- **FR-39** A list of who still holds what, filterable to those past their
  event's return-by date.
- **FR-40** A phone number can be revealed for chasing. **This is the only
  audited action in the app.**

### 4.8 member directory

- **FR-41** Unchanged in behaviour; renamed throughout. The directory is
  authoritative and an unknown SID is a hard block for a front-desk volunteer.
- **FR-42** An admin or owner can issue a temporary ID for somebody genuinely
  absent from the directory. *(Existing behaviour, retained.)*

### 4.9 Removals

Each is a deletion of working code, and each one is what makes the rest simple
enough to be fast.

- **FR-47** **Item location is removed** — rack, row and box columns, the
  composed location label, the "no location set" warning, and every
  location-ordered list. Props now live in boxes and costumes in bags, so where
  an item sits on a shelf is no longer a thing anyone needs to know. This
  retires an entire class of the app's existing behaviour, including the
  walking-order pick-list that was previously "the pattern that most defines
  this app".
- **FR-48** **Transit and shipment tracking removed** in full.
- **FR-49** **End-of-day verification removed.** Returns are final on hand-back;
  three quantity views collapse to one.
- **FR-50** **Item categories removed.**
- **FR-51** **Audit reduced to phone reveals.** No other action is recorded.

### 4.10 Access

- **FR-43** **FRONT DESK** — check-out, check-in, look up a SID, reveal a phone
  number. Restricted to one gender's records.
- **FR-44** **ADMIN** — everything except the audit view.
- **FR-45** **OWNER** — everything.
- **FR-46** Every restriction is enforced in the service layer. Hiding a control
  is a convenience, never the boundary. *(Invariant 14.)*

---

## 5. Non-Goals (Explicit)

| Not building | Why |
|---|---|
| Transit / shipment tracking | Removed entirely. The app is check-in/out only |
| End-of-day verification | Removed. Returns are final on hand-back |
| Item categories | Removed entirely |
| Per-item shelf location | Removed. Containers are now the storage unit |
| Location-ordered walking lists | Nothing left to order by |
| A second return date | The event date is the return date |
| Audit of anything but phone reveals | Owner's decision. See Risks |
| Sections | Exists in the real process; deliberately not modelled |
| Per-line return dates at the desk | One date per event, set once |
| Self-service collection | Everything goes through a desk |
| Enforcing props-in-boxes / costumes-in-bags | Convention, not a rule |

---

## 6. MVP Scope

Cut line is **5 September**. Anything not needed to run the desk that day is out.

### 6.1 In scope

Events with return-by dates · containers with known contents · paste-based bulk
allocation · packing with tick-off · the rewritten desk flow · check-in without
verification · the returns and overdue list · the three access tiers · deletion
of transit, EoD, categories and audit-beyond-phone.

### 6.2 Out of scope for MVP

- A visual container editor. Paste is the editor; a wrong line is corrected in
  the basket at the desk.
- Label printing for boxes and bags.
- Any reporting beyond the returns list and the existing exports.
- Dropping the retired database columns. Code stops using them; the columns go
  after the event, because dropping is irreversible.

---

## 7. Success Metrics

All four were selected as mattering. Each carries a counter-metric, because
every one of them can be gamed by making a different thing worse.

| # | Metric | Counter-metric |
|---|---|---|
| SM-1 | Median time from SID entered to handover confirmed — target **under 30s** | Items issued to the wrong person because the desk was rushing |
| SM-2 | Share of items returned by their event's return-by date | Items marked returned that were not physically handed back |
| SM-3 | People who leave without what they came for — target **zero** | Items issued to people not entitled to them |
| SM-4 | A volunteer who has never seen the app completes a collection unaided | Mistakes made confidently and never noticed |

SM-1 and SM-3 pull against each other by design. A desk optimised only for speed
turns people away; a desk optimised only for correctness queues. Both are
reported.

---

## 8. Non-Functional Requirements

- **NFR-1 Throughput.** 1000+ collectors across **multiple simultaneous desks**.
  Two desks must never oversell the last unit, nor both issue the same container.
- **NFR-2 Latency.** Under a second to show a person's entitlements. Functions
  now run beside the database in Frankfurt; that must not regress.
- **NFR-3 Perceived speed.** Every navigation gives immediate feedback. A screen
  that appears frozen gets tapped again.
- **NFR-4 Unreliable network.** Tent wifi. Submissions are idempotent, offline is
  a persistent banner and never a toast, and a request that did not land never
  shows success.
- **NFR-5 Phone-first.** Volunteers' own mixed devices. Tap targets ≥ 44px,
  readable in daylight, primary action thumb-reachable, hover never load-bearing.
- **NFR-6 No training.** The common path must be completable by someone seeing it
  for the first time, with no mode to enter and nothing to remember.
- **NFR-7 Privacy.** Phone numbers are never logged, exported or displayed except
  through the audited reveal. No personal data beyond a SID enters the audit log.
- **NFR-8 Forward-only migrations.** Nothing may be dropped that holds live event
  data.

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| **Container double-issue.** 1000+ people and multiple desks make this real, and the current stock lock protects items, not containers | FR-11 — a container is collectable once, refused by name on the second attempt |
| **No EoD safety net.** A miscount at the desk now goes straight into availability, where before it was caught at verification | Accepted by the owner. Reconciliation still reports discrepancies |
| **Almost no audit trail.** With only phone reveals recorded, "who issued this and when" becomes unanswerable | Accepted by the owner. Flagged because it is irreversible after the fact — nothing retroactively recreates the trail |
| **10 days, live app, forward-only migrations.** Procession Day is 2 Sep, and collection starts days before that, so the real deadline is late August | Additive-only schema changes; nothing existing is rewritten. Deletions remove code first, columns after the event. Scope is cut against 2 Sep, not 5 Sep |
| **Location is removed before containers exist.** Between deleting shelf locations and having every box and bag packed, the app can describe neither where an item is nor which container holds it | Sequence the work so container data lands before location is deleted, not after |
| **Allocation data does not arrive in time** | Paste tool ships early and accepts a minimal column set. The desk degrades to plain item selection (FR-28), so a missing list is slow, not fatal |
| **Volunteers' own phones** | Already the design target; no change, but no room to regress either |

---

## 10. Open Questions

| # | Question | Blocks |
|---|---|---|
| ~~OQ-1~~ | ~~Event dates~~ — **resolved:** Procession Day 2 Sep, Parade Day 5 Sep; return-by is the event date | — |
| ~~OQ-2~~ | ~~Live loans~~ — **resolved:** none. Every transaction, return and audit row to date is test data | — |
| ~~OQ-3~~ | ~~File shapes~~ — **resolved:** costume inventory is Bag Number, ID, Description, Quantity. Per-person is SID, Event, costume ID | — |
| OQ-4 | Are container labels unique per event, or globally? | FR-7, FR-11 |
| OQ-5 | Who staffs the desk, and how many desks at once? | Sizing NFR-1 |
| ~~OQ-6~~ | ~~Finding a loose extra item once location is gone~~ — **resolved:** there are no spares. Anything of that kind is handled manually, outside the app | — |

None blocks starting: the schema, the paste tool and the deletions can all
proceed while these are open.

**On OQ-6, for the record.** No note field, no location substitute, nothing
stored. Everything the app tracks lives in a container, and the rare exception
is a human problem handled off-system. FR-27 is unaffected — the desk can still
add any item to a collection; the app simply never claims to know where an
unpacked one physically is.

---

## 11. Assumptions Index

| # | Assumption | How to correct |
|---|---|---|
| A-1 | `[ASSUMPTION]` Container labels are unique **within an event** — Box #12 at Procession Day and Box #12 at Parade Day are different boxes | OQ-4 |
| ~~A-2~~ | ~~Items return between events~~ — **confirmed.** Procession Day items are due back 2 Sep and Parade Day runs on the 5th, so stock genuinely does come back in between. Feasibility warnings stay **per event** | — |
| A-3 | `[ASSUMPTION]` Bags are packed fresh per event rather than carried over | Confirm with owner |
| A-4 | `[ASSUMPTION]` The allocation files reference items by their `P-XXX` / `C-XXX` code, and people by SID | OQ-3 |
| A-5 | `[ASSUMPTION]` A group lead collects their group's box; individual members do not collect props separately | Confirm with owner |
| A-6 | `[ASSUMPTION]` "Multiple desks" means 2–4 concurrent, not dozens | OQ-5 |
