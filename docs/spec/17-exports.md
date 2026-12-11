# 17 — Exports

One export exists: the **still-owed list as an Excel file**, from the
*Still owed* screen. The wider export and backup design in the original
specification (a Google Sheet mirror, damage and loss exports, a bulk contact
export) was not carried through the August reset; it is kept in
[archive/17-backup-and-exports.md](archive/17-backup-and-exports.md).

Route: `GET /owed/export` (`src/app/(app)/owed/export/route.ts`). A route
handler rather than a server action, because it is a download.

## What it contains

- **What the screen shows, nothing more.** The same service
  (`getStillOwed`), the same SID and name filters, the same gender scope. An
  export that returned more than the page would be a way of reading past a
  scope.
- **One row per item line, not per person**, grouped Overdue, Due today, Due
  tomorrow, Later, with a blank *Done* column to tick off.
- **The phone column only for the owner.** On screen a number is needed to
  chase somebody, and access to the desk is the control. A file leaves the
  building, so it needs the stricter `export.contact` capability, which only
  `OWNER` holds (invariant 16).

## Who can take it

`overdue.export`, held by `ADMIN` and, through inheritance, `OWNER`. A refusal
returns a plain 403 rather than a crash; `requireCapability` has already
written the `ACCESS_DENIED` audit row by then.

## What is logged

One audit row per export, recording **how many rows and whether phone numbers
were included**, never a name, SID or number (invariant 20b: a record that
something left never contains what left).
