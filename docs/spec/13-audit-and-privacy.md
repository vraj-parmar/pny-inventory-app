# 13 — Audit and Privacy

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: the Sheet mirror and the bulk contact export. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Two obligations that reinforce each other: **everything that happens is recorded**,
and **personal data is not handed out casually**. The second is only credible because
of the first.

Satisfies FR-14, FR-90, FR-91, FR-93, FR-95, NFR-07, NFR-08.

---

## Part 1 — The audit log

### What is logged, and what is not

One rule decides it:

> **Log it if it changed the database, if it sent personal data out of the
> building, or if somebody was refused.**

| Logged | Why |
|---|---|
| Every completed submission — check-out, check-in, EoD decisions | They changed stock or a loan |
| Every database change — items, users, groups, shipments, imports, stock adjustments, contact edits | They changed a record |
| Every phone-number reveal | The one sensitive READ in the system (FR-91) |
| Every permission breach — denied capability, out-of-scope lookup, refused sign-in | Somebody tried something they should not |
| Every notification sent to a person, and every one that failed | Personal data left the building — the same reason an export is logged (FR-114) |

| NOT logged | Why not |
|---|---|
| Started or abandoned forms | Nothing was committed, so there is nothing to explain |
| Successful SID lookups | A read that changes nothing, done hundreds of times a day |
| Not-found SIDs | A mistyped number, not a breach |
| A notification SKIPPED for want of an address | Nothing was sent and nobody was refused. Coverage is a reporting question, not an audit one |

An earlier draft logged intentions as well as outcomes — every form opened,
every SID typed. That buries the entries that matter under thousands that do
not, and an audit log nobody can read is an audit log nobody uses. A scoped
volunteer reaching into the other gender's list is the signal; a volunteer
mistyping an SID is not.

**Gender scope only produces a breach when the user is actually scoped.** A
`BOTH`-scoped volunteer serving either list is doing their job, and nothing is
recorded.

### The guarantee

Three properties make the logging above a guarantee rather than an aspiration:

1. **Written in the same database transaction as the change it records.** If the
   change commits, the audit row commits. If the audit write fails, the change
   rolls back. An un-audited mutation is not representable (NFR-07).
2. **Append-only at the database grant level.** The application role holds
   `INSERT` and `SELECT` on `AuditLog` and nothing else. Not a convention a
   future migration can quietly violate.
3. **Actor and subject are snapshots, not foreign keys.** `actorEmail` and
   `subjectPersonSid` are copied in as text, so an entry stays readable after
   the user or person it referred to is deleted.

Ordering uses a `bigserial` id, so sequence never depends on clock skew between
serverless instances.

### Action taxonomy

| Group | Actions |
|---|---|
| **Auth** | `AUTH_SIGN_IN`, `AUTH_SIGN_IN_DENIED`, `AUTH_SIGN_OUT` |
| **Permission breaches** | `ACCESS_DENIED`, `PERSON_LOOKUP_OUT_OF_SCOPE` |
| **Contact** | `PHONE_REVEALED`, `PHONE_ADDED`, `PHONE_UPDATED` |
| **Check-out** | `CHECKOUT_CONFIRMED`, `CHECKOUT_COMPLETED`, `CHECKOUT_CANCELLED` |
| **Check-in** | `RETURN_SUBMITTED`, `RETURN_ON_BEHALF`, `RETURN_COMPLETED`, `RETURN_CANCELLED` |
| **EoD** | `EOD_VERIFIED`, `EOD_FAILED` |
| **Items** | `ITEM_CREATED`, `ITEM_UPDATED`, `ITEM_LOCATION_SET`, `ITEM_STOCK_ADJUSTED` |
| **Groups** | `GROUP_CREATED`, `GROUP_UPDATED`, `GROUP_ALLOCATION_CHANGED`, `GROUP_PACKED`, `GROUP_LEAD_CHANGED` |
| **Transit** | `SHIPMENT_CREATED`, `SHIPMENT_UPDATED`, `SHIPMENT_DEPARTED`, `SHIPMENT_DEPARTURE_UNDONE`, `SHIPMENT_ARRIVED`, `SHIPMENT_ARRIVAL_UNDONE`, `SHIPMENT_RECEIVED`, `SHIPMENT_DISCREPANCY_RECORDED` |
| **Users** | `USER_CREATED`, `USER_ROLE_CHANGED`, `USER_SCOPE_CHANGED`, `USER_DEACTIVATED`, `AUDITOR_GRANTED`, `AUDITOR_REVOKED` |
| **Notifications** | `NOTIFICATION_SENT`, `NOTIFICATION_FAILED` |
| **Data** | `IMPORT_RUN`, `EXPORT_GENERATED`, `BACKUP_SYNCED`, `RECONCILIATION_RUN`, `RECONCILIATION_MISMATCH`, `CONTACT_PURGED`, `SETTING_UPDATED` |

`RETURN_ON_BEHALF` is written **alongside** `RETURN_SUBMITTED` whenever the
returner differs from the loan owner, carrying both SIDs. A separate action
rather than a payload flag, because "show me every return someone made for
somebody else" is a question that will be asked.

**Retired.** `CHECKOUT_STARTED`, `CHECKOUT_ABANDONED`, `RETURN_STARTED`,
`RETURN_ABANDONED`, `PERSON_LOOKUP` and `PERSON_LOOKUP_NOT_FOUND` remain in the
database enum — PostgreSQL cannot drop enum values without recreating the type,
which is not worth a migration — but nothing writes them.

### The audit interface (FR-95)

Owner and auditors only. Three views:

**Overview** — activity over time, counts by action group, most active users, phone
reveals today, denied access attempts, incomplete transactions, reconciliation
mismatches. Every figure clicks through to the filtered table.

**Full table** — reverse chronological, virtualised. Columns: time, actor, action,
subject SID, summary, outcome. A row expands to show the `data` payload.

**Search** — filter by any combination of date range, actor, action or action group,
subject SID, entity, outcome, and free text across the summary and payload.

The single most important query has a name and a preset: **"everyone who viewed a
phone number today"**. If the interface makes that awkward it has failed at its main
job.

Export is available and is itself audited (`AUDIT_EXPORTED`).

---

### Notifications

A check-out or check-in confirmation is the first thing this app sends to a
person rather than to a volunteer. That makes it the same category of event as
an export: **personal data leaving the building**, and audited for the same
reason.

`NOTIFICATION_SENT` and `NOTIFICATION_FAILED` record the subject's SID, which
kind of message it was, and the outcome. They record **neither the address nor
the body** (invariant 20b). The address is the thing being protected; writing it
into an append-only log that outlives `PersonContact` would defeat the purge.

A notification **skipped** because the person has no address is not logged at
all. Nothing was sent and nobody was refused, so under the rule above there is
nothing to record — and at an event where most people may have no address on
file, logging every skip would bury the sends. How many people are reachable is
a reporting question, answered by `hasEmail` counts, not by the audit log.

> **Email is held to a stricter rule than phone.** A phone number has an audited
> reveal because volunteers genuinely need to ring people. Nobody needs to read
> an address — the app sends to it. So there is no reveal path, and an email
> address is never displayed anywhere in the interface.

## Part 2 — Phone numbers

### The policy

> Phone numbers are never fetched by default. Reading one is a separate, deliberate,
> logged request.

### How it is enforced (NFR-08)

Not by hiding a field in the UI — by making the number **absent from the query**.

Contact details live in `PersonContact`, a table apart from `Person`. Person queries
across the whole app return rows that physically do not contain a phone number,
because the column is not on them. There is no default include, no "just this once"
join, and no way to forget.

The desk still needs to know *whether* a number exists — to decide between prompting
for one (FR-12) and offering to show one (FR-14). It reads a **boolean**,
`hasPhone`, computed in the database. Knowing a number exists is not knowing the
number.

### The reveal path — RETIRED

> **This section describes how it used to work.** The reveal was removed and
> reading a number is no longer audited. `revealPhoneAction` and its service
> still exist in the tree with **no callers**; they are dead code awaiting
> deletion, not a live path.

It used to be one operation, `person.revealPhone(sid)`: assert the capability
and gender scope, write a `PHONE_REVEALED` audit row, then return the number.

**Why it went.** The desk has to CHECK the number on every collection — a wrong
number is somebody nobody can chase — and it cannot check what it is not allowed
to see. A tap that always ends in "yes, show me" is not a gate. And the audit
row said nothing new: a collection already records who served whom, so a
"viewed" row beside it added no fact while burying the entries that matter
(invariant 20a).

**Access to the screen is the control.** Reaching anything that renders a number
already means desk access.

### Where a number is readable now

Four screens, all behind authentication, none audited for reading:

| Screen | Why it needs one |
|---|---|
| Person page (`getDeskView`) | Read back aloud before handing anything over |
| Overdue list (`/owed`) | Chasing what is still out is the screen's only job |
| Setup → Boxes | Ringing a lead who has not come for their box |
| Setup → Costumes | Ringing somebody who has not come for their costume |

The two Setup lists show a number only for rows that have **not** been
collected. Once it is collected there is nothing to chase, and a number on every
row is a number read by everybody for no reason.

**Changing a number is still audited**, because that changes the database. The
audit row records who, for which SID, and whether one existed before — never the
numbers themselves (invariant 20b).

### Calling out

Numbers open in **WhatsApp**, not the dialler. The people doing the chasing are
on UK SIMs and a proportion of the numbers are foreign, so a normal dial bills
them internationally for every follow-up.

`PersonContact.phone` is stored verbatim and is not E.164 — across the live data
not one value carries a `+`, and the column also holds email addresses, `n/a`
and spreadsheet errors. So `src/lib/phone.ts` normalises for the link only:
a leading `0` becomes `44`, a leading `+` is trusted, and anything that cannot
make a plausible international number renders as plain text rather than a link
to nobody. **The displayed number is never rewritten** — it has to be readable
aloud and copyable, because "assume UK" is knowingly wrong for the foreign ones.

### Adding and correcting

- **No number on record** → the desk is prompted to add one (FR-12). A country
  selector plus a national number, stored E.164 (FR-13). International numbers are
  the norm here, not an edge case — people are arriving from four countries.
- **Number on record** → "show number" reveals it, and it can be corrected (FR-15).
  A correction is audited as an event — who changed it, for which SID, and
  whether a number existed before — but **the numbers themselves are not
  recorded**.

  > An earlier draft of this document said corrections should log the old and new
  > values, on the grounds that a mistyped correction destroys the only way to
  > reach someone. That contradicted the retention guarantee below: the audit log
  > is append-only and outlives `PersonContact`, so any number written into it
  > would survive the purge and could never be redacted. The audit log would
  > quietly become the longest-lived copy of exactly the data this design keeps
  > at arm's length.
  >
  > A mistyped number is recoverable — the desk re-reads it from the person at
  > their next collection. An unpurgeable contact history is not. The retention
  > guarantee wins.

---

## Part 3 — Data protection

### Minimisation

The app holds SID, name, gender, and optionally phone and email. Nothing else about a
person. Gender is held because access scoping requires it (FR-05), not for reporting.

### Exports

This is where a careful policy most easily leaks, so the rule is explicit:

| Export | Contains phone numbers? | Who | Audited |
|---|:---:|---|:---:|
| Google Sheet mirror (scheduled) | **No** | Automatic | ✓ |
| Full inventory export | No | Admin | ✓ |
| Damage and loss export (FR-42) | No | Admin | ✓ |
| Overdue export (FR-64) | No — SID and name only | Admin | ✓ |
| Contact export | **Yes** | **Owner only** | ✓ |

The scheduled Sheet mirror deliberately excludes phone numbers. It is a backup for
*running the desk* — which needs people, items, locations and outstanding loans, none
of which is a phone number. Mirroring contact details into a spreadsheet on a
schedule would quietly undo the entire reveal-on-request policy, since a
spreadsheet has no concept of an audited read.

Chasing overdue returns needs numbers, so the overdue screen offers the same audited
per-person reveal. Bulk contact extraction is a separate, owner-only, audited
operation — deliberately more friction than clicking one name at a time.

### Retention

**There is no scheduled purge.** The owner triggers deletion manually when they judge
the event closed (Q-06, resolved 2026-08-09).

- `PersonContact` rows are purged by an owner-only operation. Loans, returns and
  audit entries survive — they reference SIDs, not contact details, so purging
  contact data costs no operational history.
- The audit log is retained in full. It contains no phone numbers: a `PHONE_REVEALED`
  entry records *that* a number was read, never the number itself.
- Exports containing contact details are the owner's responsibility once downloaded;
  the app cannot recall them, and the runbook says so plainly.

> **This is the weakest link in the privacy design, and deliberately so.** A manual
> purge is one that in practice often never happens — which is precisely why every
> other control here is structural rather than procedural. Phone numbers being off
> the person row, and every read being audited, hold regardless of when deletion
> occurs.
>
> To keep the decision live rather than forgotten, the dashboard shows **"contact
> data retained — N days since event close"** to the owner once the event end date
> has passed, linking to the purge. It is a reminder, not a deadline; nothing
> deletes itself.

### Things that must never happen

A checklist for reviewing any new screen or payload:

- A phone number in a response for a request that did not explicitly ask for one
- A phone number in a log line, error message, or telemetry event
- A phone number in the Sheet mirror or any non-owner export
- A bulk reveal — one call returning numbers for many people
- A name or number visible to a user outside their gender scope
- A reveal that returns the number before the audit row commits
