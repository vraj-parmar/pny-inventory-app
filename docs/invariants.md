# Invariants and conventions

> **Read this before changing anything.** These rules trump generic best practice
> when they conflict. Nearly every one exists because the previous version of this
> system got it wrong in production.

Full specification in this folder. Start at [README.md](README.md).

---

## What this is

Mobile-first logistics app for the Paris Community Festival: props and costumes checked
out to and returned by individuals in a tent in Paris, plus international transit
tracking. Built in four weeks for a two-week event. Replaces `../v1-app`, a
spreadsheet-backed v1 whose bugs shaped this design.

**Stack:** Next.js 15 App Router · React 19 · TypeScript strict · Tailwind ·
PostgreSQL (Neon) · Prisma · Auth.js with Google · Vercel.

---

## The invariants

Breaking any of these is a bug, however good the reason looks.

### Quantities

1. **There are exactly three quantity views.** On loan, awaiting EoD, still owed.
   Defined in [docs/04](04-quantity-semantics.md). If you are inventing a
   fourth, stop.
2. **Never display gross.** "Ever taken out, ignoring returns" must not reach a
   screen. v1 showed it on the return list and told people they owed items they had
   already handed back.
3. **Availability uses on loan.** A returned-but-unverified unit is deliberately not
   back in stock.
4. **"Does this person still owe something?" uses still owed.** The overdue list and
   the check-in cap both subtract pending returns.
5. **The check-in cap is per person and item, never per item alone.** Enforced on the
   client *and* independently on the server. v1's server capped per item — a live
   bug that let someone return more than they had.

### Returns

6. **A return records which check-out it repays.** `ReturnAllocation` rows, written
   at the moment of return, FIFO by earliest expected return date. Never re-infer
   this at read time.
7. **FIFO allocates the *settled* amount to the earliest date**, so the remainder
   sits on later dates. Backwards, and people stay flagged overdue after returning.
8. **Reversal sets `reversedAt`. It never deletes.**
9. **One return line per (item, condition).** Not three counters on one row.

### State

10. **Lock the row whose state you are transitioning, then re-read it, inside the
    transaction.** Matching on an ID alone is not enough, and neither is
    re-reading on its own: two people with stale screens both see the open
    status before either writes, and both proceed. Locking a *related* row —
    the item, say — does not help, because it serialises the writes without
    stopping either from having decided to write. The end-of-day check had
    exactly this hole and turned a two-unit return into `verifiedReturnedQty: 4,
    pendingReturnedQty: -2`, inventing stock nobody had.
11. **`VERIFIED`, `FAILED` and `RECEIVED` are terminal.** Corrections are new
    records, not edits.
12. **No partial EoD verification.** All-or-nothing per line.
13. **Stock commits at check-out confirmation, not at handover.**
13a. **Collection is terminal, recorded on the container, and written in the same
    transaction as the check-out.** A box and a costume allocation each carry
    `collectedAt`; the confirm claims them under a row lock and re-reads inside
    the transaction, because an id alone cannot tell you whether another desk
    claimed it while this screen was open. Returning the items does **not**
    un-collect them — stock comes back, the allocation does not, or a lead is
    offered their group's props a second time.
13c. **Props are worked at BOX level everywhere.** Check-out, check-in, the
    pick-list, the drop-off list, the overdue list and the end-of-day queue all
    name the box and, where there is something to tick, tick the box. A box goes out packed and
    comes back packed, so check-out and check-in each show one row per box with
    the contents behind a disclosure — never eight rows a volunteer has to
    agree with under queue pressure. `CheckoutLine.boxId` is what makes it
    possible: the same prop sits in several boxes, so no read-time lookup can
    say which one was opened. Downstream of a return the box comes back through
    `ReturnAllocation`, which is the row recording which check-out was repaid.
    Costumes and anything added loose stay item-level, because they never had a
    box. Verification stays per LINE — box-level ticking must not become
    partial EoD verification (invariant 12).
13b. **The desk shows what is still owed, never what was allocated.** Anything
    collected is filtered out in the QUERY, not dimmed on the screen, and an
    event with nothing left disappears with it. A row that cannot be actioned
    is one every volunteer reads, decides about and ignores, on every lookup,
    with a queue waiting.
13c. **The packed count wins.** Until a box is packed, `BoxItem.plannedQty` is
    what the desk offers; the moment it is, `packedQty` is — what is fetched,
    what is charged, and what is owed back. The plan stays on screen beside it
    as the record of the shortfall. Charging the plan for a box that went out
    short is the v1 bug in a new costume: chasing somebody for two garlands
    that were never in the crate they were handed. One helper decides this
    (`issuableQty` in `src/lib/boxes.ts`) and every reader uses it.
13d. **A count of `0` is not the same claim as no count at all.** `0` is "I
    looked, there are none", and the line leaves the desk. `null` is "nobody
    counted this", and it falls back to the plan. `markPacked` refuses until
    every line has a number, so a packed `null` cannot arise through the app —
    but it exists in seeded and imported rows, and treating it as zero would
    silently vanish a crate on the morning a group arrives for it.
13e. **Packing is a record, never a gate.** An unpacked box stays collectable,
    flagged "not packed yet". A packing team running late must not be able to
    stall the front door.
13f. **Changing what a box should hold un-packs it.** An edit or a re-paste
    means the count was taken against a plan that no longer exists, so the box
    goes back in the queue — and the number of boxes that happened to is
    REPORTED, because somebody physically counted those crates.

### Security and privacy

14. **The service layer is the security boundary.** Middleware checks authentication
    only. Layout gating is a UX affordance. Never assume a check happened upstream.
15. **Phone numbers are not on the person row.** They live in `PersonContact`,
    so an ordinary person query physically cannot return one. **Reading one is
    no longer audited; changing one still is.** The reveal-before-read rule was
    retired deliberately: the desk must CHECK the number on every collection —
    a wrong number is an item nobody can chase — and it cannot check what it is
    not allowed to see. A "viewed" row beside a collection that already records
    who served whom adds no fact and buries the entries that matter (20a).
    Access to the screen is the control.
16. **Never put a phone number in a log, an error, telemetry, the Sheet mirror, or
    any non-owner export.**
17. **Out-of-scope and not-found return identical responses.** "Exists but not
    yours" leaks membership of the other list.
18. **Only the `OWNER` grants auditor access.** Not admins, not other auditors.
19. **The audit route returns 404 to non-auditors, not 403.** It should not be
    visible at all.

### Data integrity

20. **Every mutation writes its audit row in the same transaction.** The service
    helper takes the audit payload as a required argument, so forgetting is a type
    error.
20a. **Log it if it changed the database, if it sent personal data out of the
    building, or if somebody was refused.** Nothing else. Started or abandoned
    forms, successful SID lookups and not-found SIDs are NOT logged: they
    committed nothing, and logging them buries the entries that matter. A
    `BOTH`-scoped user serving either gender is not a breach.
    A **revisable draft is not a change worth logging** either: ticking one line
    while packing writes no audit row, and declaring the whole box packed writes
    exactly one, carrying the counts. A row per tick would bury the entry that
    matters, which is the harm this rule exists to prevent.
20b. **A record that something left never contains what left.** An export logs
    its row count, never its rows. A phone reveal logs that a number was read,
    never the number. A notification logs that mail was sent, never the address
    or the body. `AuditLog` is append-only and outlives `PersonContact`, so
    anything written into it survives the purge and can never be redacted — it
    would quietly become the longest-lived copy of exactly the data the rest of
    this design keeps at arm's length.
21. **Row-lock contended items, ordered by item id** — a consistent order everywhere,
    so concurrent operations cannot deadlock.
22. **`requestId` is generated when a form opens, not at submit.** Generating at
    submit mints a fresh id per retry and defeats idempotency entirely.
23. **`AuditLog` is append-only at the grant level.** Insert and select, nothing
    else.
24. **Location is three columns composed in code.** Never store the composed string.
    A v1 sheet formula went stale and lied about 76 rows.
25. **Reconciliation reports; it never repairs.** Silently patching a number destroys
    the evidence of the bug that caused it.

---

## Conventions

### Code

- TypeScript `strict`. No `any` at a service boundary.
- Zod at every server boundary, before anything else runs.
- Server actions for anything driven by a form or button; route handlers only for
  cron, downloads and health.
- Operations return `{ ok: true, data }` or `{ ok: false, code, message }`. Never
  throw strings — the desk needs actionable errors.
- Layering: route → server action → **service** → data. Business rules live only in
  the service.
- Enums are database enums, never free-text. v1's string statuses drifted into
  variants that comparisons silently missed.

### Naming

Use the vocabulary from [docs/04](04-quantity-semantics.md) exactly:
`onLoan`, `awaitingEod`, `stillOwed`, `available`. Do not introduce synonyms —
`outstanding`, `pending` and `remaining` all sound right and all mean something
slightly different to the next reader.

### Dates

- Timestamps `timestamptz`; dates `date`.
- Everything is **Europe/Paris**.
- "Today" is computed once per request on the server and passed down. **Never from
  the browser.** Two volunteers standing together must see the same overdue list.
- **Never write `new Date(\`${d}T00:00:00\`)`.** With no offset it parses in the
  server's zone — UTC on Vercel, something else on a laptop, Paris on neither.
  The two column types need different answers and `src/lib/dates.ts` has both:
  `toDbDate` for a `date` column (UTC midnight, which is what a `date` round-trips
  as), `startOfDayInParis` / `endOfDayInParis` for a `timestamptz` (the real
  instant Paris midnight happens, 22:00Z or 23:00Z the day before). Swapping them
  is a silent 1–2 hour error: it hid the first hours of each Paris day from the
  audit overview, which read as "nothing happened today".

### UI

- Mobile first. Tap targets ≥ 44 px, primary action thumb-reachable, hover never
  load-bearing.
- Every list defines loading, empty, error and offline states.
- Offline is loud: banner, disabled actions. **Never a success toast for a request
  that did not land.**
- Location-ordered lists always sort rack → row → box. It is a walking order.
- **A visible blocking error disables the primary action.** If the screen is
  telling someone something is wrong, the submit button must not be clickable —
  a live button invites a click that will fail, or worse, succeed in a way the
  message said it should not. Clear the error when the user edits whatever
  caused it, so the block lifts the moment it is fixed.
- `LocationLabel` and `PhoneReveal` carry rules, not styling — do not inline what
  they do.
- **A client component may not import a runtime value from a service.** Services
  import `db`, so a value import drags all of Prisma into the browser bundle and
  the build dies with an opaque chunking error about `node:module`. Types are
  fine — they are erased. Put shared constants in a pure module instead
  (`eod-reasons.ts`, `reconciliation-checks.ts`, `role-labels.ts`). This has now
  bitten three times.

### Running it

- **The database is local. `docker compose up -d --wait` before anything.**
  Neon bills compute-hours, not queries, so a test run that woke the branch for
  a 100-second suite kept billing for the whole autosuspend window afterwards,
  and every save against `next dev` re-woke the dev branch. Both now run against
  Postgres 17 in Docker — the same version Neon runs, so the suite proves
  something about the database the event actually uses. Neon wakes only for
  production and CI. The suite went from ~100s to ~17s as a side effect.
- **Dumping from Neon needs the container's own client.** A Homebrew `pg_dump`
  is version 14 and refuses to dump a 17 server, and the `postgres:17` image
  ships no CA bundle, so `verify-full` fails until you
  `docker cp /etc/ssl/cert.pem pny-postgres:/tmp/ca.pem` and append
  `sslrootcert=/tmp/ca.pem`. Do not "fix" this by dropping to `sslmode=require`.
- **Never run `npm run build` while `npm run dev` is running.** Both write to
  `.next`, and the build deletes manifests out from under the dev server —
  which then serves `Internal Server Error` on every route with a wall of
  `ENOENT: _buildManifest.js.tmp` in its log. Nothing is wrong with the code.
  Stop dev, build, restart dev. Same for `rm -rf .next`.
- Signed-out smoke tests only prove middleware redirects. To exercise a real
  page, mint a session against the dev branch and pass it as the
  `authjs.session-token` cookie.
- **A brand-new Tailwind utility needs a hard refresh in dev.** Utilities are
  generated on demand from scanned files, so a class used for the first time in
  a new file is missing from any CSS chunk the browser already holds. The
  symptom is nasty: `bg-x text-white` with no `bg-x` rule renders a
  *white-on-white, invisible* element that is present and clickable in the DOM.
  Cost an hour once. Hard refresh before believing a control is missing.

### Git

- Conventional commits.
- Migrations are **forward-only during the event.** A rollback that drops a column
  drops live event data with it.

---

## Things people get wrong here

| Instinct | Why it is wrong |
|---|---|
| "Just join the phone number in, it's one field" | Defeats the entire privacy design. Use `hasPhone`, then the audited reveal |
| "Show how many they took out" | That is gross. Show still owed |
| "Make availability go up when they return it" | Not until the EoD check passes |
| "Allow a partial verify, the count was nearly right" | Fail it and re-enter. Partial verification reintroduces proportional arithmetic |
| "The client already checked the quantity" | The client is a convenience. The server re-checks under a lock |
| "Middleware already verified the role" | It verified a session. Nothing else |
| "Add the person if their SID isn't found" | Still a hard block **for a volunteer**. An admin or owner can issue a temporary `T-` ID, which demands a phone, an email and a reason — more than a directory person ever provides |
| "Grey the collected box out so they can see it was collected" | Remove it. The desk screen is a to-do list, and history lives in the transaction |
| "Delete the allocation on reversal" | Set `reversedAt`. Deleted rows cannot be audited |
| "Hand over what the sheet says the box holds" | Once it is packed, hand over what was COUNTED. The sheet is a plan; the count is a fact |
| "An uncounted line on a packed box means it is not there" | It means nobody looked. Fall back to the plan — treating it as zero vanishes a crate from the desk |
| "Block collection until the box is packed" | Packing is a record, not a gate. A late packing team must never stall the desk |
| "Paste the sheet again to fix one box" | A paste REPLACES every box it names and un-packs them. Edit the one box |
| "Store a quantity of zero so the line stays visible" | Remove the line. Zero of something is a row every reader decides about and ignores |
| "Just delete the box, nothing has gone out" | Only if no `CheckoutLine` points at it, cancelled ones included. History has to keep pointing somewhere |
| "Cache the revealed phone number" | Interaction-scoped only. Never stored |
| "Fix the reconciliation mismatch in the database" | Report it. The mismatch is evidence |

---

## Open questions

Live in [docs/02-requirements.md](02-requirements.md#open-questions). Q-03,
Q-05, Q-06 and Q-07 were resolved by the owner on 2026-08-09.

Still open and blocking: **Q-08** (when the import files arrive, and whether items
already carry printed `P-`/`C-` codes), **Q-02** (the role roster), **Q-01** (event
dates and which day is PNY).

---

## Keeping this current

Behaviour changes update the document first, then the code. A doc describing what the
code used to do is worse than no doc — the next person believes it.
