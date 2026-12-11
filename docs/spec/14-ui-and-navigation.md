# 14 — UI and Navigation

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: the dashboard, transit screens and reconciliation. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Mobile-first, not mobile-adapted. Every screen is designed for a volunteer holding a
phone in one hand, standing in a tent, with someone waiting. Laptop use works but is
the secondary case.

Satisfies FR-100 to FR-102, FR-116, NFR-01 to NFR-03, NFR-10, NFR-11.

---

## Information architecture

Navigation shows only what the viewer's role and gender scope permit
([12](12-access-control.md)). Absent capabilities produce **absent nav entries**, not
disabled ones.

| Section | Route | Capability | Shown to |
|---|---|---|---|
| Dashboard | `/` | `dashboard.view` | Everyone |
| Check Out | `/desk/check-out` | `desk.checkout` | Everyone |
| Check In | `/desk/check-in` | `desk.checkin` | Everyone |
| Returns due | `/returns` | `overdue.view` | Everyone |
| EoD Checks | `/eod` | `eod.verify` | EoD checker + |
| Inventory | `/inventory` | `item.view` | Everyone |
| Transit | `/transit` | `transit.view` | Logistics + (scope `BOTH`) |
| Receiving | `/transit/receiving` | `receiving.perform` | Logistics + (scope `BOTH`) |
| Groups | `/groups` | `group.manage` | Admin + |
| Admin | `/admin` | `item.manage` | Admin + |
| Users | `/admin/users` | `user.manage` | Admin + |
| Audit | `/audit` | `audit.view` | Auditors only |

**Audit is invisible.** No nav entry, and the route returns **404** rather than 403
for everyone else (FR-93). A 403 confirms the area exists; the brief is explicit that
it should not even be visible.

### Shell

| Viewport | Navigation |
|---|---|
| Mobile | Bottom tab bar with the four most-used destinations for that role; the rest behind a "More" sheet |
| Desktop | Persistent left sidebar, full list |

Bottom placement is deliberate — the top of a phone screen is out of thumb reach, and
this app is used one-handed while holding something else.

The four desk-role tabs: **Check Out · Check In · Returns · Dashboard.**

---

## Mobile patterns

| Pattern | Rule |
|---|---|
| Tap targets | ≥ 44 px, ≥ 8 px apart (NFR-03) |
| Primary action | Fixed to the bottom of the viewport, thumb-reachable, never scrolled away |
| Destructive action | Never adjacent to the primary action |
| Hover | Never load-bearing (NFR-03) |
| Numeric entry | `inputMode="numeric"` for SID and quantity — the keypad, not the keyboard |
| Quantity | Stepper with `−` / `+` **and** a typable field. Steppers are slow past ~5 |
| Long lists | Virtualised; search before scroll |
| Modals | Bottom sheets on mobile, centred dialogues on desktop |
| Sorting | Location-ordered lists always sort rack → row → box |
| Colour | Never the sole carrier of meaning — pair with icon or text (NFR-10) |
| Contrast | Readable in a tent in daylight; no low-contrast greys for real content |

### The pick-list / drop-off list

The pattern that most defines this app. Used by check-out (FR-19–22) and check-in
(FR-35–36).

- Opens on success and **stays open** — it is a working document, not a
  confirmation toast.
- Full-height sheet on mobile.
- **Survives navigation and refresh**, restored from the server. Losing it mid-walk
  means starting the walk again.
- One tickable row per item: code, name, quantity, `Rack 3 · Row B · Box 12`.
- Sorted into a walking order, with a running "4 of 6 collected" counter.
- Close is enabled only when every row is ticked, and asks for confirmation naming
  the person.
- A blank location renders **"Location not set"** in a warning style — never an empty
  `Rack · Row ·` skeleton.

### States (NFR-11)

Every list defines four:

| State | Requirement |
|---|---|
| Loading | Skeleton matching the real layout — no layout shift on arrival |
| Empty | Says what would appear here and what to do next. Never a blank panel |
| Error | What failed, and a retry. Never a bare "Something went wrong" |
| Offline | **Loud and unambiguous** (NFR-04) — a persistent banner, primary actions disabled, pointing at the degraded-mode runbook |

The offline state is the one most worth getting right. The app is online-only
([16](16-architecture.md)); the worst possible outcome is a volunteer believing a
check-out succeeded when it did not.

---

## Dashboard (FR-100 to FR-102)

The landing screen. Summarises everything the viewer is permitted to see, and
**every figure is a link** to the filtered detail behind it (FR-102). A number nobody
can drill into is a number nobody can act on.

Tiles are scoped by role and gender ([12](12-access-control.md)).

### For everyone

| Tile | Figure | Links to |
|---|---|---|
| Out now | Items on loan | Inventory filtered to items with holders |
| Overdue | People with something past due | Returns → Overdue |
| Due today | Obligations due today | Returns → Due today |
| Awaiting check | Returns pending EoD | EoD queue |
| Low stock | Items with zero available | Inventory filtered |

### EoD checkers

| Tile | Figure |
|---|---|
| To check | **All** return lines awaiting verification, not just today's |
| Unchecked over a day | Lines sitting more than 24 h — a warning, since that is stock nobody can lend ([08](08-flow-eod-checks.md)) |
| Failed today | Lines failed today, with reasons |

### Logistics (scope `BOTH`)

| Tile | Figure |
|---|---|
| At London / In transit / In Paris | Items per transit stage |
| Awaiting receiving | Arrived shipments not yet counted |
| Discrepancies | Lines where received ≠ expected |
| No location set | Received items with no rack/row/box |

### Admin and owner

| Tile | Figure |
|---|---|
| Incomplete transactions | Left in `AWAITING_HANDOVER` / `AWAITING_DROPOFF` |
| Damaged / lost | Running totals |
| Reconciliation | Mismatches from the last run ([04](04-quantity-semantics.md#reconciliation)) |
| Last backup | Time of the last successful Sheet sync |

### Owner and auditors

| Tile | Figure |
|---|---|
| Phone reveals today | Count, linking to the audit search |
| Denied access attempts | Count, linking to the audit search |
| Contact data retained | Owner only. "N days since event close", linking to the purge. Appears only once the event end date has passed. A reminder, never an automatic deletion ([13](13-audit-and-privacy.md)) |

Quantity labels use the vocabulary from
[04-quantity-semantics.md](04-quantity-semantics.md) exactly — "available", "on
loan", "still owed". Never an unlabelled number, and never a gross figure.

---

## Inventory screen

Searchable, filterable grid of items: code, name, category, availability, location,
status. Filters for type, category, availability and location.

An item opens a detail view: photo, description, quantities broken down as available
/ on loan / damaged / lost, current holders with quantities and due dates, and its
transit position.

Admins can create and edit items here (FR-116), including locations — so the
catalogue is not import-only.

---

## Design system

Small and consistent. This is a four-week build; the component set should be boring.

| Token group | Notes |
|---|---|
| Colour | Neutral base, one accent for primary actions, plus semantic red / amber / green for overdue, due-today and settled |
| Type | One family, tabular numerals for all quantities — columns of numbers must align |
| Radii | One card radius, one control radius |
| Spacing | 4 px scale |
| Motion | 150–200 ms, and never blocking an action |

**Status is a chip**, consistently coloured and always carrying text:
`Available` · `Some out` · `All out` · `Overdue` · `Due today` · `Awaiting check` ·
`Verified` · `Failed` · `Damaged` · `Lost`.

### Component inventory

`AppShell` · `BottomNav` · `Sidebar` · `StatTile` · `StatusChip` · `PersonCard` ·
`ItemRow` · `QuantityStepper` · `LocationLabel` · `PickList` · `SearchField` ·
`FilterPanel` · `BottomSheet` · `ConfirmDialog` · `PhoneReveal` · `EmptyState` ·
`ErrorState` · `LoadingSkeleton` · `OfflineBanner`.

`LocationLabel` and `PhoneReveal` are the two that carry rules rather than styling:
the first composes rack/row/box in code and handles the missing case, the second is
the only component permitted to display a phone number and always goes through the
audited reveal.
