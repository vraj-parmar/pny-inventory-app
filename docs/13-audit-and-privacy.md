# 13 — Audit and Privacy

Two obligations that reinforce each other: **everything that happens is recorded**,
and **personal data is not handed out casually**. The second is only credible because
of the first.

Satisfies FR-14, FR-90, FR-91, FR-93, FR-95, NFR-07, NFR-08.

---

## Part 1 — The audit log

### The guarantee

> Every transaction is logged, completed or not, and every access to a phone number
> is logged separately from the transaction that prompted it.

Three properties make that a guarantee rather than an aspiration:

1. **Written in the same database transaction as the change it records.** If the
   change commits, the audit row commits. If the audit write fails, the change rolls
   back. An un-audited mutation is not representable (NFR-07).
2. **Append-only at the database grant level.** The application role holds `INSERT`
   and `SELECT` on `AuditLog` and nothing else. Not a convention a future migration
   can quietly violate.
3. **Actor and subject are snapshots, not foreign keys.** `actorEmail` and
   `subjectPersonSid` are copied in as text. An entry stays readable after the user
   or person it referred to is deleted — a dangling reference would make the log lie
   by omission.

Ordering uses a `bigserial` id, so sequence never depends on clock skew between
serverless instances.

### Action taxonomy

| Group | Actions |
|---|---|
| **Auth** | `AUTH_SIGN_IN`, `AUTH_SIGN_IN_DENIED`, `AUTH_SIGN_OUT` |
| **Person** | `PERSON_LOOKUP`, `PERSON_LOOKUP_NOT_FOUND`, `PERSON_LOOKUP_OUT_OF_SCOPE` |
| **Contact** | `PHONE_REVEALED`, `PHONE_ADDED`, `PHONE_UPDATED` |
| **Check-out** | `CHECKOUT_STARTED`, `CHECKOUT_ABANDONED`, `CHECKOUT_CONFIRMED`, `CHECKOUT_COMPLETED`, `CHECKOUT_CANCELLED` |
| **Check-in** | `RETURN_STARTED`, `RETURN_ABANDONED`, `RETURN_SUBMITTED`, `RETURN_ON_BEHALF`, `RETURN_COMPLETED`, `RETURN_CANCELLED` |
| **EoD** | `EOD_VERIFIED`, `EOD_FAILED` |
| **Items** | `ITEM_CREATED`, `ITEM_UPDATED`, `ITEM_LOCATION_SET`, `ITEM_STOCK_ADJUSTED` |
| **Groups** | `GROUP_CREATED`, `GROUP_UPDATED`, `GROUP_ALLOCATION_CHANGED`, `GROUP_PACKED`, `GROUP_LEAD_CHANGED` |
| **Transit** | `SHIPMENT_CREATED`, `SHIPMENT_UPDATED`, `SHIPMENT_DEPARTED`, `SHIPMENT_DEPARTURE_UNDONE`, `SHIPMENT_ARRIVED`, `SHIPMENT_ARRIVAL_UNDONE`, `SHIPMENT_RECEIVED`, `SHIPMENT_DISCREPANCY_RECORDED` |
| **Users** | `USER_CREATED`, `USER_ROLE_CHANGED`, `USER_SCOPE_CHANGED`, `USER_DEACTIVATED`, `AUDITOR_GRANTED`, `AUDITOR_REVOKED` |
| **Access** | `ACCESS_DENIED` |
| **Data** | `IMPORT_RUN`, `EXPORT_GENERATED`, `BACKUP_SYNCED`, `RECONCILIATION_RUN`, `RECONCILIATION_MISMATCH`, `CONTACT_PURGED` |
| **Audit** | `AUDIT_VIEWED`, `AUDIT_SEARCHED`, `AUDIT_EXPORTED` |

`RETURN_ON_BEHALF` is written **alongside** `RETURN_SUBMITTED`, not instead of it,
whenever `returnedByPersonId` is set. It carries both SIDs — whose loan closed and
who stood at the desk. A separate action rather than a payload flag, because "show me
every return someone made for somebody else" is a question that will be asked, and it
should be one filter rather than a JSON search.

**Auditors are audited.** Reading the log is itself a logged action. Access to the
most sensitive view in the system is exactly the access most worth recording, and an
auditor who could read invisibly would be the one gap in the guarantee.

### Logging incomplete transactions (FR-90)

"Completed or not" covers three distinct situations, and they are recorded
differently on purpose:

| Situation | Recorded as | Why |
|---|---|---|
| Volunteer opens the form and walks away before confirming | `CHECKOUT_STARTED` then `CHECKOUT_ABANDONED` — audit only, no transaction row | Nothing was committed, so there is nothing to reverse. A database row would imply stock moved |
| Confirmed but the handover was never completed | A real row left in `AWAITING_HANDOVER`, plus `CHECKOUT_CONFIRMED` | Stock **was** committed. This is a live operational problem, not just a log line |
| Confirmed then cancelled mid-collection | `CHECKOUT_CANCELLED`, stock released | A real event with a real reversal |

`CHECKOUT_STARTED` fires when an SID is successfully resolved and the volunteer
begins selecting items — not on page load, which would drown the log in noise.
Abandonment is inferred from navigation away or a session timeout.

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

### The reveal path

One operation, `person.revealPhone(sid)`:

1. Assert the `person.revealPhone` capability and that the subject is in the caller's
   gender scope.
2. Write a `PHONE_REVEALED` audit row — actor, subject SID, timestamp, IP, user
   agent, and the context that prompted it (check-out, overdue chase).
3. Return the number.

**The audit row is written before the number is returned, in the same transaction.**
Reveal-then-log leaves a window where the number escapes unrecorded.

The revealed number is held in component state for that interaction only. It is never
cached, never written to local storage, and disappears on navigation.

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
of which is a phone number. Mirroring contact details every fifteen minutes into a
spreadsheet would quietly undo the entire reveal-on-request policy, since a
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
