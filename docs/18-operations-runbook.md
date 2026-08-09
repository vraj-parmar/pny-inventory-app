# 18 — Operations Runbook

Setting the system up, running it during the event, and what to do when something
breaks.

Satisfies FR-110 to FR-112, FR-115.

---

## Part 1 — Import file specifications

Publish these early. The files can be prepared in parallel with the build, and they
are the one dependency the schedule cannot absorb slipping.

Both accept **CSV or XLSX**. Headers are matched on text, case-insensitively, so
column order does not matter. Extra columns are ignored.

### Directory (FR-110)

| Column | Required | Format | Notes |
|---|:---:|---|---|
| `SID` | ✓ | text | Unique. The identifier stated at the desk |
| `FirstName` | ✓ | text | |
| `Surname` | ✓ | text | |
| `Gender` | ✓ | `Gents` \| `Ladies` | **Drives access scoping** (FR-05) |
| `Phone` | | text | **Must start with a country code** (`+44…`, `0033…`). See below |
| `Email` | | text | Optional, unused by current flows |

**Gender is required, not optional.** A person with no gender cannot be served by a
scoped volunteer at all (A-01) — they are invisible to everyone except `BOTH`-scoped
users, which is a confusing failure at a busy desk.

### Phone numbers — a country code is COMPULSORY

Every number must start with a country code. `+33 6 12 34 56 78` and
`0033 6 12 34 56 78` are both fine; `06 12 34 56 78` is not and will be skipped.

| Written as | Result |
|---|---|
| `+44 7400 123456` | Imported |
| `0044 7400 123456` | Imported |
| `07400 123456` | **Skipped**, with the row number in the preview |

This is deliberate. The directory spans four countries, and there is no safe way
to resolve a bare national number:

- Assuming one country silently drops every number from the other three.
- Trying each country in turn produces confidently **wrong** numbers. Measured
  during the build: a German `0151 23456789` parses as a valid *Indian* number,
  because India's numbering plan matches almost any ten-digit string.

A missing number is recoverable — the desk prompts for one on first collection.
A plausible-looking wrong number is not, because nobody knows to check it until
they cannot reach someone about an overdue costume.

**A bad number never blocks a person.** They still import; only the number is
skipped. Skipped numbers are listed with their row numbers so you can fix them
and re-import — the import is idempotent, so re-running costs nothing.

Adding country codes in Excel: if the column has lost its leading `+`, a formula
like `="+44"&RIGHT(A2,LEN(A2)-1)` restores it for a column of UK numbers.

### Item catalogue (FR-111)

| Column | Required | Format | Notes |
|---|:---:|---|---|
| `Type` | ✓ | `Prop` \| `Costume` | Determines the `P-` / `C-` prefix |
| `Name` | ✓ | text | |
| `TotalQty` | ✓ | integer ≥ 0 | Units that exist |
| `Code` | | `P-000` / `C-000` | Omit to auto-assign the next sequence |
| `Category` | | text | |
| `Description` | | text | |
| `Origin` | | `India` \| `the US` \| `London` \| `Paris` | |
| `Rack` / `Row` / `Box` | | int / letter / int | Usually set later by receiving |
| `PhotoUrl` | | url | |

### Group allocations

| Column | Required | Notes |
|---|:---:|---|
| `GroupName` | ✓ | Created if absent |
| `LeadSID` | ✓ | Must exist in the directory |
| `Gender` | ✓ | The group's scope |
| `ItemCode` | ✓ | Must exist in the catalogue |
| `PlannedQty` | ✓ | integer ≥ 1 |

### Import rules (FR-112)

- **Idempotent.** Matched by `SID` and by item `Code`. Re-running an updated file
  updates in place.
- **Non-destructive.** Never deletes. A person absent from a later file is *not*
  removed — they may have items out. Removal is a deliberate deactivation.
- **Never orphans a loan.** Existing check-out lines are untouched by any import.
- **Dry run first.** Every import previews creates, updates and warnings, and must be
  confirmed before writing.
- **All-or-nothing.** One transaction. A malformed row aborts the run with the row
  number — a half-imported directory is worse than none.
- **Audited** (`IMPORT_RUN`) with counts and the file name.

A `totalQty` reduced below what is currently on loan is rejected, naming the item.
That is not an import problem, it is a stock adjustment
([15](15-api-operations.md)).

---

## Part 2 — Setup

Roughly in order.

### Infrastructure

1. Create the Neon project; note the pooled and direct connection strings.
2. **Enable point-in-time recovery.** Before go-live, not after.
3. Create the Vercel project, link the repository, set environment variables
   ([16](16-architecture.md)).
4. Run migrations against the direct endpoint.
5. Verify the audit table's grants: `INSERT` and `SELECT`, no `UPDATE`, no `DELETE`.

### Google

6. Create the Google Cloud project and an OAuth 2.0 web client.
7. Add redirect URIs for production, preview and `http://localhost:3000`.
8. Create a service account for the Sheet mirror; share the backup Sheet with its
   email as an editor.

### Application

9. Seed the owner from `OWNER_EMAIL`.
10. Owner signs in and adds users with roles and gender scopes (Q-02).
11. Import the directory, then the catalogue — dry run first, both times.
12. Confirm the backup cron fires and the Sheet populates.
13. Run receiving for arrived stock so items have locations.
14. Walk one full cycle end to end on a phone: check-out → check-in → EoD → overdue.

### Before the event

- [ ] Every volunteer can sign in **on their own phone**
- [ ] Gender scopes verified — a scoped user genuinely cannot see the other list
- [ ] Every item that can go out has a location
- [ ] Backup Sheet populating, freshness visible on the dashboard
- [ ] **Restore rehearsal done** ([17](17-backup-and-exports.md))
- [ ] Reconciliation clean
- [ ] PNY groups loaded, feasibility warnings reviewed
- [ ] Owner has the incident contact list

---

## Part 3 — Event day

### Opening

1. Dashboard: check reconciliation is clean and the backup is fresh.
2. Resolve any transaction left in `AWAITING_HANDOVER` or `AWAITING_DROPOFF`
   overnight — see below.
3. Confirm volunteers are signed in.

### During

Desk volunteers use Check Out and Check In. The two situations worth briefing them on:

- **An SID is not found.** That person cannot collect. There is no override. Direct
  them to an admin — the answer is a directory correction, not a workaround.
- **The connection drops.** The banner appears and actions disable. Switch to the
  degraded procedure below. Do not keep tapping.

### Closing

1. EoD checkers work the queue until it is empty ([08](08-flow-eod-checks.md)).
2. Review failed checks — each reopens a loan.
3. Review the overdue list; chase using the audited reveal.
4. Confirm the last backup sync succeeded.
5. Run reconciliation.

---

## Part 4 — Incidents

### Connection lost at the desk (NFR-04)

**Symptom:** offline banner, primary actions disabled.

1. **Do not keep tapping.** Nothing was submitted.
2. Switch to paper: SID, item codes, quantities, return date, time.
3. If it lasts, open the backup Sheet — `Outstanding`, `Items`, `People` — and keep
   serving from it ([17](17-backup-and-exports.md)).
4. When service returns, re-enter the paper transactions.
5. Run reconciliation.

### Transaction stuck in `AWAITING_HANDOVER`

**Meaning:** stock was committed and nobody confirmed it left the tent.

1. Find it on the dashboard's incomplete-transactions tile.
2. Establish what happened. Ask the volunteer if they are still around.
3. Items handed over → **Complete** it. Items never left → **Cancel** it, releasing
   the stock.

Never leave one open overnight. It is stock the system believes is out and nobody
holds.

### Reconciliation mismatch

R1–R8 in [04](04-quantity-semantics.md#reconciliation).

1. **Do not repair by hand.** A mismatch is a bug, and patching the number destroys
   the evidence.
2. Record the report and tell the owner.
3. Use the audit log to trace the entity's history.
4. R5 or R6 — negative availability, or totals that do not add up — is urgent: stock
   has been lent that does not exist.

### Backup sync failing

1. Check the service account still has editor access to the Sheet.
2. Check `GOOGLE_SERVICE_ACCOUNT_JSON` and `BACKUP_SHEET_ID`.
3. Trigger `backup.syncNow` manually.
4. If it stays broken, take an on-demand export at least hourly until it is fixed.
   The database is still safe; what is lost is the ability to keep serving if the app
   goes down.

### A volunteer needs removing immediately

Deactivate them in Users. Database-backed sessions mean it takes effect on their very
next request ([12](12-access-control.md)).

### Wrong quantity discovered after receiving

Receiving is terminal. Use `item.adjustStock` with a reason
([15](15-api-operations.md)); it is audited with before and after.

### A phone number was revealed inappropriately

1. Audit → search `PHONE_REVEALED`, filtered by actor or subject SID.
2. Every reveal has an actor, a timestamp and the context that prompted it.
3. Act on the person; revoke access if needed.

---

## Part 5 — After the event

1. Final EoD sweep; resolve every outstanding return.
2. Export everything: inventory, transactions, damage and loss, audit.
3. Run the outbound transit leg if it is in use ([11](11-flow-transit.md)).
4. Final reconciliation.
5. Take a final backup and archive the Sheet.
6. Deactivate all users except the owner.
7. **Purge `PersonContact` when the owner decides** — there is no scheduled deletion
   (Q-06). Loans, returns and audit entries survive; they reference SIDs, not contact
   details, so nothing operational is lost.

   The dashboard reminds the owner with a "contact data retained — N days since event
   close" tile once the event end date has passed. It is a prompt, not a deadline.
   Anyone who downloaded a contact export holds a copy the app cannot recall — chase
   those separately.
