# 12 — Access Control

> **Status, December 2026.** Parts of this document describe features that were specified but removed or replaced in the August 2026 reset: transit and receiving capabilities. [README.md](../README.md#what-was-actually-built) lists what the app does now.

Two independent dimensions: **what** you may do (role) and **whose data** you may do
it to (gender scope). Keeping them separate is deliberate — folding gender into the
role list would double every role and guarantee that someone eventually forgets one.

Satisfies FR-01 to FR-06, FR-55, FR-94, FR-101, NFR-09.

---

## Authentication

Volunteers land on a sign-in page and authenticate with **Google** (FR-01).

- Sign-in succeeds only if the Google account's email matches an **active `User`
  row** (FR-02). There is no self-registration and no "request access" flow — an
  unknown email is simply refused.
- The allowlist is managed **inside the app** by admins (FR-03), not by redeploying
  a config value. v1 kept it in a deployment secret, which meant every staffing
  change required a deploy.
- Sessions are **database-backed, not JWT**. Deactivating a user takes effect on
  their next request rather than whenever a token happens to expire. During an event
  where someone's phone might be lost or handed on, that difference matters.
- A denied sign-in is itself an audit event (`AUTH_SIGN_IN_DENIED`) — repeated
  attempts against unknown emails are worth being able to see.

The `OWNER` is seeded by email at first deploy (`owner@example.com`) and is the
only role that cannot be created through the UI.

**This must be the Google account itself, not an alias.** Sign-in matches on the
email Google returns in the ID token. A secondary address attached to that account —
`owner.alias@example.org` is one — will not match, and the owner would be locked out
of their own deployment.

---

## Roles

Hierarchical — each role includes everything below it.

```
OWNER
 └── ADMIN
      ├── LOGISTICS
      └── EOD_CHECKER
           └── VOLUNTEER
```

| Role | Purpose |
|---|---|
| `VOLUNTEER` | Runs the desk: check-out, check-in, on-behalf returns |
| `EOD_CHECKER` | Everything a volunteer does, plus verifying the day's returns |
| `LOGISTICS` | Everything a volunteer does, plus transit tracking and Paris receiving |
| `ADMIN` | Manages items, groups, users, exports and settings |
| `OWNER` | Everything, plus granting audit access and managing admins |

`AUDITOR` is **not a role**. It is a separate boolean flag, orthogonal to the
hierarchy, because audit access is not "more of" the same authority — an admin has no
business reading the audit log by virtue of being an admin.

---

## Gender scope

Every user has a scope: `GENTS`, `LADIES` or `BOTH`.

**Scope applies to the person a transaction is for**, using the `gender` on their
directory record. Items are not gender-tagged; the catalogue is shared (A-08).

| Applies to | Does not apply to |
|---|---|
| Check-out and check-in | Item catalogue and availability |
| Person lookup and phone reveal | Transit and shipments |
| Overdue and chase lists | Paris receiving |
| Group operations (via the group's gender) | Item locations |
| Dashboard figures about people | Dashboard figures about stock |

Two hard rules:

- **A scoped user looking up an out-of-scope SID gets "not found in your area", not
  the person's details.** Returning "this person exists but you may not serve them"
  leaks membership of the other list. The lookup is refused before any name is read.
- **Transit management requires `BOTH`** (FR-06). This is a scope requirement, not a
  role one — a `LOGISTICS` user scoped to `GENTS` cannot manage shipments.

---

## Capability matrix

The authoritative list. Every operation in
[15-api-operations.md](15-api-operations.md) maps to exactly one capability here, and
`—` means denied. **No blank cells.**

| Capability | VOLUNTEER | EOD_CHECKER | LOGISTICS | ADMIN | OWNER | Scoped? |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| `desk.checkout` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `desk.checkin` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `desk.checkin.onBehalf` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `person.lookup` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `person.revealPhone` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `person.updatePhone` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `item.view` | ✓ | ✓ | ✓ | ✓ | ✓ | No |
| `overdue.view` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `group.checkout` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `dashboard.view` | ✓ | ✓ | ✓ | ✓ | ✓ | Yes |
| `eod.verify` | — | ✓ | — | ✓ | ✓ | Yes |
| `transit.view` | — | — | ✓ | ✓ | ✓ | `BOTH` |
| `transit.manage` | — | — | ✓ | ✓ | ✓ | `BOTH` |
| `receiving.perform` | — | — | ✓ | ✓ | ✓ | `BOTH` |
| `item.manage` | — | — | — | ✓ | ✓ | No |
| `item.adjustStock` | — | — | — | ✓ | ✓ | No |
| `group.manage` | — | — | — | ✓ | ✓ | Yes |
| `overdue.export` | — | — | — | ✓ | ✓ | Yes |
| `export.damageLoss` | — | — | — | ✓ | ✓ | No |
| `export.contact` | — | — | — | — | ✓ | Yes |
| `contact.purge` | — | — | — | — | ✓ | No |
| `import.run` | — | — | — | ✓ | ✓ | No |
| `backup.runNow` | — | — | — | ✓ | ✓ | No |
| `settings.manage` | — | — | — | ✓ | ✓ | No |
| `user.manage` | — | — | — | ✓ | ✓ | No |
| `user.manageAdmins` | — | — | — | — | ✓ | No |
| `user.grantAuditor` | — | — | — | — | ✓ | No |
| `audit.view` | — | — | — | — | flag | No |
| `reconciliation.run` | — | — | — | ✓ | ✓ | No |

`audit.view` reads **flag**, not ✓: it depends on `isAuditor`, which the `OWNER` may
grant to anyone including a volunteer. The `OWNER` holds it implicitly.

`export.contact` — a bulk export containing phone numbers — is owner-only by design.
See [13-audit-and-privacy.md](13-audit-and-privacy.md).

### Privilege escalation rules

| Rule | Reason |
|---|---|
| Nobody may change their own role or scope, including the owner | Removes the simplest self-escalation |
| Only `OWNER` may create, modify or demote an `ADMIN` | Stops admins minting peers |
| Only `OWNER` may set or clear `isAuditor` (FR-94) | Explicitly required; **an auditor cannot grant audit access to anyone** |
| An admin may only assign roles strictly below their own | Standard hierarchy containment |
| A scoped admin may only manage users within their own scope | A `GENTS` admin cannot create a `BOTH` user |

---

## Enforcement

Four layers. Only the third is the real boundary; the others are performance and
presentation.

### 1. Edge middleware — authentication only

Checks that a session exists and redirects to sign-in otherwise. **It does not check
roles.** Role and scope live in the database, and reaching the database from the edge
on every request costs more than it saves. Never move an authorisation decision here
on the assumption it is "already checked" — it is not.

### 2. Server layouts — section gating

Each protected section's server layout checks the capability for its area and stops
rendering if absent. This prevents a user seeing a shell they cannot use. It is a
UX affordance, not a security control.

The audit section is different: it returns **404, not 403** (FR-93). A 403 confirms
the area exists. The brief is explicit that audit "shouldn't even be visible to other
users", so it is indistinguishable from a URL that was never built. Its navigation
entry is absent, not disabled.

### 3. Service layer — the actual boundary

Every mutating and every sensitive read operation begins by:

1. Loading the session user from the database — never trusting client-supplied role,
   scope or user ID.
2. Asserting the capability from the matrix above.
3. For scoped capabilities, loading the **subject person from the database** and
   asserting their gender is within scope. The subject's gender is never taken from
   the request.
4. Validating input with Zod before anything else runs.

A denial writes an `ACCESS_DENIED` audit row and returns a generic error. Denials
are worth seeing: a pattern of them is either a bug or someone probing.

This layer runs regardless of how the operation was reached, so a route added later
that forgets a check still cannot bypass it.

### 4. Database — append-only audit

The application's database role has `INSERT` and `SELECT` on `AuditLog` and nothing
else. No `UPDATE`, no `DELETE`. A bug cannot rewrite history and neither can a
careless migration. See [13-audit-and-privacy.md](13-audit-and-privacy.md).

---

## Testing this

The permission matrix is a table, so test it as one. For every capability × every
role × every scope, assert allow or deny at the **service layer** — not through the
UI, which only proves the button was hidden.

The cases most worth writing by hand:

- A `GENTS`-scoped volunteer looking up a `LADIES` SID receives "not found in your
  area" and no name is read from the database.
- A `LOGISTICS` user scoped to `GENTS` is refused `transit.manage`.
- An `ADMIN` attempting `user.grantAuditor` is refused and audited.
- An `AUDITOR` who is otherwise a `VOLUNTEER` can read the audit log but cannot
  grant that access to anyone else.
- A user deactivated mid-session is refused on their very next request.
- Any user attempting to modify their own role or scope is refused.
