# 17 — Backup and Exports

Two different needs that are easy to conflate:

- **Backup** — if the app is unavailable, can the event carry on?
- **Export** — someone needs data in a spreadsheet to work with.

Satisfies FR-42, FR-64, FR-113 to FR-115.

---

## What "backup" has to guarantee

> If the app is down for two hours on the busiest day, the desk can keep working from
> the backup, and the work can be re-entered afterwards.

That is a stronger requirement than "the data is recoverable". Neon's point-in-time
recovery already protects against data *loss*; it does nothing for a volunteer
standing at a desk with a queue. Two mechanisms, addressing different failures:

| Failure | Protection |
|---|---|
| Data corrupted or deleted | Neon point-in-time recovery |
| App or network unavailable during the event | **The Google Sheet mirror** |
| Someone needs to work in Excel | On-demand exports |

---

## The Google Sheet mirror (FR-113)

A one-way sync, **app → Sheet**, run **on demand** from a button.

The refresh calls `POST /api/cron/backup`, authenticated by `CRON_SECRET`,
which rewrites each tab from current data via a Google service account. Each run
writes a `BACKUP_SYNCED` audit row, and the dashboard shows the last successful sync
time — a backup nobody can see the freshness of is a backup nobody trusts.

### Refreshing it (FR-113)

**There is no schedule.** The mirror is refreshed by an **admin or the owner**
pressing *Refresh the backup Sheet* on the dashboard, which is gated on
`backup.runNow`.

> Every automatic run woke the Neon database to read the whole directory. On a
> two-hourly cadence that was burning compute around the clock to keep a copy
> fresh that nobody was reading at 3am. The owner traded the cadence for the
> cost on 2026-08-16.

**The trade, stated plainly:** if nobody presses the button, the fallback is as
stale as the last press. The dashboard shows the age beside the button and says
outright that nothing refreshes it on its own. Press it when the tent opens,
after any busy period, and before closing.

`POST /api/cron/backup` still exists, authenticated by `CRON_SECRET`, so the
mirror can be fired when the app itself is the suspect. It does not run on a
timer. During the event a manually triggered GitHub workflow could fire it for
the same reason; that workflow was removed in December 2026 with the deployment.

### Tabs

Named for the question someone is asking, not for the query behind them, and
ordered so the three that matter are the first three. "Outstanding" is what a
developer calls it; **WHO HAS WHAT** is what a volunteer is trying to find out
at 9am with a queue in front of them.

| Tab | Contents | Why it is there |
|---|---|---|
| `START HERE` | How to use the file, how stale it is, what not to do | Someone opens this because something has gone wrong — the worst moment to work out how it is meant to be used |
| `WHO HAS WHAT` | SID, name, item, **still owed**, due date, days overdue, location | **The critical one.** Overdue rows are red |
| `ON THE SHELF` | Location first, then code, item, should-be-on-shelf, on loan, total | Read while walking the racks, so it leads with where things are |
| `WHO IS WHO` | SID, full name, first, surname, gents/ladies | Confirm identity at the desk. Full directory |
| `Today` | Today's movements in plain words — "Took out" / "Brought back" | Reconcile the day |
| `Awaiting check` | Return lines pending EoD, in walking order | Continue EoD checks |
| `Groups` | Group, lead, item, planned vs packed | PNY day fallback |
| `Damage & loss` | Item, quantity, damaged or lost, who, note | Running record |
| `Meta` | Sync times, duration, row counts per tab | Prove freshness at a glance |

`START HERE` is prose, not a grid: no filter, a narrow label column and a wide
wrapped column of sentences. It states outright that the file is a copy, that
anything typed into it is ignored, and that new transactions go on paper — the
single most likely misunderstanding.

### What the mirror deliberately excludes

**Phone numbers.** Running the desk needs people, items, locations and outstanding
loans — not contact details. Mirroring numbers into a spreadsheet on a schedule
would quietly undo the entire reveal-on-request policy
([13](../13-audit-and-privacy.md)), because a spreadsheet has no concept of an audited
read. Chasing overdue returns uses the per-person audited reveal, or the owner-only
contact export.

Also excluded: the audit log (owner-only, exported separately) and any internal ids.
The Sheet uses SIDs and item codes — the identifiers a human can act on.

### The desk tabs (degraded mode)

Three tabs the mirror **creates once and then never touches**:

| Tab | What it is for |
|---|---|
| `DESK ENTRY` | One row per movement: SID, item code, quantity, OUT or IN, condition. Name and item name fill themselves in and warn on an unknown SID or code |
| `LIVE STOCK` | Shelf count at the last sync, minus what has gone out, plus what has come back |
| `CHECK A PERSON` | Type an SID, see what they still hold |

This is how the desk keeps working when the app does not, replacing "write it
on paper". Everything else in the file is rewritten wholesale every sync, so a
formula or a typed row on a mirror tab survives only until the next run — these
sit outside that and read the mirror's tabs as reference data.

**Create once, never overwrite** is the contract. The cost is that editing a
formula here does not reach a spreadsheet that already has the tab: delete the
tab and the next sync rebuilds it.

Three things learned by typing into it rather than by reading the formulas:

- **SIDs must be plain text.** Typed into an "automatic" cell, `99338` becomes a
  number and matches nothing, because the app's SIDs are text — leading zeros
  are significant. Input cells are forced to TEXT and lookup keys wrapped in
  `TO_TEXT`.
- **The auto-filling columns need protecting.** Tabbing across a row types
  straight over the formula and kills the lookup for every row below. They are
  warning-protected, never locked — a hard lock would stop the desk dead when
  somebody genuinely needs to override.
- **Row offsets fail silently.** A table whose self-references are off by one
  still renders; it just reports the row below's numbers. It told us somebody
  who had taken three items owed none.

`scripts/verify-backup-sheet.mjs` exercises all of this against a real
spreadsheet and asserts the **computed** numbers. Run it after changing
`deskTabs()` and once before the event — every bug these tabs have had was
invisible in the formula text and obvious the moment a movement was typed in.

### What the volunteers see

Only five tabs are visible: `START HERE`, `DESK ENTRY`, `LIVE STOCK`,
`CHECK A PERSON` and `Groups`. The rest are hidden — still written, still
correct, still what the desk formulas read from. `LIVE STOCK` carries the item's
location so there is no reason to open `ON THE SHELF` at all.

Hiding happens when a tab is first created and is never re-asserted: it is a
decluttering default, not a rule, and unhiding something to look it up should
not be undone ten minutes later.

What it deliberately cannot do, stated on `START HERE` so it is read before it
matters: no cap on returning more than was taken, no protection against two
desks lending the same last unit, and no end-of-day verification — returns count
back onto the shelf immediately, which the app would not do until verified.

### Formatting

The mirror is not a data dump — it is the screen a volunteer uses when the app
is gone. Every tab is written with a frozen, styled header row, a filter across
the header, auto-sized columns, and red highlighting on any row with days
overdue above zero. Formatting is re-applied on every run, because a full
rewrite clears it and because someone will eventually tidy a column by hand.

The `People` tab is rewritten only when the directory has actually changed
(row count plus latest edit). It is ~49,000 rows; reproducing an identical tab
on every run is the one thing likely to push a run past its function
timeout.

### The Excel twin

`backup` is also available as a one-click XLSX from **Exports** — the same tabs,
built from the same definitions, in a single workbook. The Sheet protects
against the app being unavailable; the workbook additionally protects against
*Google* being unavailable, which the Sheet by definition cannot. Take one
before the event and keep it offline.

### Rules

- **One-way.** Edits made in the Sheet are never read back (A-13). A two-way sync
  needs conflict resolution, which is the offline-queue problem in a different
  costume — and this app is deliberately online-only.
- **Full rewrite per tab**, not incremental. Simpler, and it cannot drift.
- **A failed sync alerts.** Two consecutive failures are a dashboard warning; the
  runbook covers manual triggering via `backup.syncNow`.
- **Access is limited** to the owner and a named operational account. It contains
  personal data, just less of it.

---

## Exports (FR-114)

All XLSX via **exceljs**, generated server-side, every one audited
(`EXPORT_GENERATED`), every one respecting the caller's gender scope.

> Originally specified as SheetJS. Changed because exceljs is already a
> dependency for reading import files, and the npm-published `xlsx` package is
> not the maintained build — the current one is distributed from the vendor's
> own CDN, and the npm copy has carried advisories. One spreadsheet library that
> both reads and writes beats two, one of which is stale.

| Export | Capability | Contents | Phones |
|---|---|---|:---:|
| Inventory | `item.view` | Items with quantities and locations | No |
| Outstanding loans | `overdue.view` | Who has what, still owed, due dates | No |
| Overdue (FR-64) | `overdue.export` | Overdue only, with days overdue | No |
| **Damage and loss** (FR-42) | `export.damageLoss` | Item, quantity, condition, who returned, on whose behalf, date, note, volunteer | No |
| Transactions | `item.view` | Check-outs and check-ins for a date range | No |
| Group plans | `group.manage` | Planned vs packed vs collected | No |
| **Contact** | `export.contact` — **owner only** | SID, name, phone | **Yes** |
| Audit | `audit.view` | Filtered audit entries | No |

### The damage and loss export

Called out explicitly in the brief, so it is a first-class export rather than a
filter on something else. One row per damaged or lost return line:

`Date · Item code · Item name · Condition · Quantity · Loan owner SID · Loan owner
name · Returned by SID · Note · Volunteer · EoD status`

Filterable by date range, condition and item.

### The contact export

The one export containing phone numbers, and therefore **owner-only** and audited
with the filters used. Deliberately more friction than revealing numbers one at a
time — bulk extraction of contact details should be a decision, not a convenience.

Once downloaded the app cannot recall it. The runbook says so plainly.

---

## Restoring

### The app is down mid-event

1. Open the backup Sheet. `Meta` shows how fresh it is.
2. Run the desk from `Outstanding`, `Items` and `People` — record check-outs and
   check-ins on paper or in a scratch tab.
3. When the app returns, re-enter the paper transactions. At a 2-hour cadence the
   Sheet can be almost two hours behind when the outage starts, so expect a busy
   morning's worth of rows rather than a handful — and expect some of them to be
   movements the app already has. `DESK ENTRY` carries an "Entered into the app?"
   column for exactly this; tick as you go.
4. Run reconciliation ([04](../04-quantity-semantics.md#reconciliation)) and resolve
   anything R1–R8 reports.

### Data loss in the database

1. Neon point-in-time recovery to just before the incident.
2. Compare against the Sheet mirror to find what fell in the gap.
3. Re-enter, then reconcile.

The Sheet is the **cross-check**, not the restore source. It is a denormalised view
without allocations or audit history — enough to keep serving people, not enough to
rebuild the ledger.

> **Test the restore before go-live.** A backup that has never been restored from is
> a hypothesis. Week 4 includes a rehearsal: open the Sheet, process three
> transactions from it on paper, re-enter them, reconcile.
