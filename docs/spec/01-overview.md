# 01 — Overview

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: transit tracking and the backup Sheet. [README.md](../README.md#what-was-actually-built) lists what the app does now.

## What this is

A logistics app for the **Paris Community Festival**, used to manage props and costumes
across an international supply chain and to run the collection desk during the event.

Two products, one backend, one database:

1. **Event-day inventory management** — a volunteer at a desk in the Paris tent
   checks items out to individuals and takes them back in, with end-of-day
   verification and overdue chasing.
2. **International inventory tracking** — the internal team records stock moving
   between India, the US, London and Paris, ending in a Paris receiving
   step that gives every item a physical location in the tent.

**Mobile is the primary target.** Laptops must work, but every screen is designed
for a volunteer holding a phone in one hand.

## The physical setup

A **30 × 15 metre tent in Paris** stores all props and costumes. Individuals come to
the desk to collect and to return. Every item has a location expressed as three
parts:

| Part | Type | Example |
|---|---|---|
| Rack | number | `3` |
| Row | letter | `B` |
| Box | number | `12` |

Displayed as `Rack 3 · Row B · Box 12`. See [D10](#decisions) — the three parts are
stored separately and the string is composed in code, never stored.

## Item identity

Every item carries a human-facing ID:

- `P-000` — a **Prop**
- `C-000` — a **Costume**

`000` is an increasing per-type index. This ID is what gets printed on labels, said
out loud at the desk, and typed into the app.

## Who uses it

| Who | What they do |
|---|---|
| Admin volunteers | Run the desk: check-out and check-in |
| EoD checkers | Verify the day's returns |
| Logistics team | Track international movement, receive stock in Paris |
| Admins | Manage items, people, users and groups |
| Owner | Everything, plus the audit log and who may see it |

Access is **role × gender scope** — some volunteers serve both gents and ladies,
some only one. See [12-access-control.md](12-access-control.md).

## The PNY day

Most of the event runs on the ordinary check-out / check-in cycle over several
weeks. One day — **PNY** — is different: around **100 groups** collect at once. Each
group's requirements are gathered in advance, and a single **group lead** (one SID)
collects everything on the group's behalf and is responsible for returning it.

The app pre-loads what each group needs so the desk skips item selection entirely:
lead gives their SID → their group's pre-packed list appears → confirm, adjust if
needed, proceed as normal. See [10-flow-pny-groups.md](archive/10-flow-pny-groups.md).

## Scope

### In scope

- Check-out and check-in, including partial quantities and returns on behalf of
  someone else
- Damage and loss logging, with an Excel export
- End-of-day verification of returns, with reversal when a check fails
- Overdue tracking — who has not returned by their expected date
- PNY group pre-allocation and group-wise check-out / check-in
- International transit tracking and Paris receiving
- Role- and gender-scoped access control
- An owner-only audit log covering every transaction and every phone-number reveal
- A role-scoped dashboard that summarises everything and links through to detail
- A scheduled Google Sheet mirror plus on-demand Excel exports

### Out of scope

| Not building | Why |
|---|---|
| Individual self-service portal | Parked by the owner. Google sign-in is for admin volunteers only. The data model does not foreclose it. |
| Barcode / QR scanning | Typed entry only. |
| Offline write queue | The app is online-only with a documented degraded mode. See [D8](16-architecture.md). |
| Multi-event / tenant support | Built for Paris only. |
| Programmatic migration from the v1 sheet | The directory and item catalogue are supplied fresh as import files. |

## Relationship to v1

A working v1 exists at `../v1-app` — a React SPA on Cloudflare reading and writing
a Google Sheet through Apps Script. It runs the event today.

Its project notes document a series of hard-won correctness bugs caused by using a
spreadsheet as a database. **v2's primary engineering goal is to make those bug
classes structurally impossible**, not to avoid them by care:

| v1 problem | v2 answer |
|---|---|
| A return never recorded which check-out it repaid | Explicit `ReturnAllocation` rows |
| Availability derived three different ways | One named formula, one place |
| Approve-then-reject could silently undo a verified return | Guarded state machine, re-read in transaction |
| Server capped returns per item, not per person | Cap enforced per person on both ends |
| A location string from a stale sheet formula lied about 76 rows | Three columns, composed in code |
| Column letters drifted twice | A real schema with migrations |
| An item could only be fully shipped or not shipped | Shipments carry quantities |

The v1 sheet is not migrated. It remains the live system until v2 takes over.

## Glossary

| Term | Meaning |
|---|---|
| **SID** | member ID — the unique identifier every individual already has. The primary key for people at the desk. |
| **Prop** | A stage or set item. IDs begin `P-`. |
| **Costume** | A garment. IDs begin `C-`. |
| **Rack / Row / Box** | The three-part storage location inside the tent. |
| **Check-out** | Handing items to an individual, with an expected return date. |
| **Check-in** | Taking items back from an individual. |
| **EoD check** | End-of-day verification that what was recorded as returned physically came back. |
| **On-behalf return** | Someone returning items belonging to a different SID. |
| **PNY** | The single high-volume day where ~100 groups collect via group leads. |
| **Group lead** | The one SID responsible for collecting and returning a whole group's items. |
| **On loan** | Units currently charged to a person — see [04-quantity-semantics.md](04-quantity-semantics.md). |
| **Still owed** | Units a person genuinely has yet to hand back. |
| **Overdue** | Still owed past the expected return date. |
| **Directory** | The supplied list of people: SID, name, gender, optional phone and email. |

## Constraints

- **Timeline: ~4 weeks** to a working app in volunteers' hands. This drives a lean
  doc set and a hard priority order — see [19-delivery-plan.md](19-delivery-plan.md).
- **Connectivity in a tent is unreliable.** The app is online-only and must fail
  loudly rather than appear to accept a write it lost.
- **Volunteers are not trained operators.** Screens must be obvious, and destructive
  or irreversible actions must be confirmable and reversible where possible.
- **Personal data is involved.** Phone numbers are never fetched by default and
  every reveal is audited. See [13-audit-and-privacy.md](13-audit-and-privacy.md).

## Success criteria

1. A volunteer can complete a check-out on a phone, in the tent, in under a minute.
2. The number of items the system says are available always matches the shelf.
3. Nobody is told they owe an item they have already handed back.
4. Every transaction and every phone reveal appears in the audit log.
5. If the app is unavailable, the desk can keep running from the Sheet backup and
   catch up afterwards.

## Where to go next

Read [docs/README.md](../README.md) for the full index and reading order. The two
documents everything else depends on are
[03-data-model.md](03-data-model.md) and
[04-quantity-semantics.md](04-quantity-semantics.md).
