"use client";

import { useEffect, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { useActionState } from "react";

import type { FormState } from "@/app/(app)/admin/users/actions";
import {
  createUserAction,
  lookupPersonAction,
  setActiveAction,
  setAuditorAction,
  updateAccessAction,
} from "@/app/(app)/admin/users/actions";
import type { GenderScope, Role } from "@/generated/prisma/client";
import { ROLE_DETAIL, ROLE_LABELS, SCOPE_LABELS, SCOPE_SHORT } from "@/lib/role-labels";
import type { UserRow } from "@/lib/services/users";

/**
 * Volunteer administration (docs/12-access-control.md).
 *
 * Every restriction shown here is enforced again in the service. What this
 * layer adds is EXPLANATION: a locked control says why it is locked, because
 * "why can't I change this?" at 9am in a tent is a support call.
 */

const IDLE: FormState = { ok: true };

export function UserAdmin({
  users,
  roles,
  scopes,
  canGrantAuditor,
  actorRole,
}: {
  users: UserRow[];
  roles: Role[];
  scopes: GenderScope[];
  canGrantAuditor: boolean;
  actorRole: Role;
}) {
  const [adding, setAdding] = useState(false);

  const active = users.filter((user) => user.isActive);
  const inactive = users.filter((user) => !user.isActive);

  return (
    <div className="space-y-6">
      {adding ? (
        <AddUser
          roles={roles}
          scopes={scopes}
          onDone={() => setAdding(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex min-h-12 w-full items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white"
        >
          Add a volunteer
        </button>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-ink">
          Active ({active.length})
        </h2>
        <ul className="space-y-2">
          {active.map((user) => (
            <UserCard
              key={user.id}
              user={user}
              roles={roles}
              scopes={scopes}
              canGrantAuditor={canGrantAuditor}
              actorRole={actorRole}
            />
          ))}
        </ul>
      </section>

      {inactive.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-semibold text-ink">
            Deactivated ({inactive.length})
          </h2>
          <p className="mb-2 text-sm text-ink-soft">
            They cannot sign in. Their records stay exactly as they were — the
            transactions they handled still name them.
          </p>
          <ul className="space-y-2">
            {inactive.map((user) => (
              <UserCard
                key={user.id}
                user={user}
                roles={roles}
                scopes={scopes}
                canGrantAuditor={canGrantAuditor}
                actorRole={actorRole}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Why an assignment is impossible, or null.
 *
 * Mirrors the service rule rather than replacing it. A LOGISTICS user covers
 * transit and receiving, which are not gendered and therefore require BOTH — so
 * a scoped admin cannot appoint one at all.
 */
function blockerFor(role: Role, scopes: GenderScope[]): string | null {
  if (role === "LOGISTICS" && !scopes.includes("BOTH")) {
    return "Logistics covers transit and receiving, which need access to both genders. Your own access is limited, so you cannot assign this role.";
  }
  return null;
}

function AddUser({
  roles,
  scopes,
  onDone,
}: {
  roles: Role[];
  scopes: GenderScope[];
  onDone: () => void;
}) {
  const [state, formAction] = useActionState(createUserAction, IDLE);
  const [role, setRole] = useState<Role>(roles.includes("VOLUNTEER") ? "VOLUNTEER" : (roles[0] ?? "VOLUNTEER"));
  const [scope, setScope] = useState<GenderScope>(scopes[0] ?? "BOTH");
  const [name, setName] = useState("");
  const [sid, setSid] = useState("");
  const [lookup, setLookup] = useState<"idle" | "missing" | "found">("idle");
  const [isLooking, startLookup] = useTransition();

  const blocker = blockerFor(role, scopes);

  // Collapse once the volunteer exists, so the list below is what you look at.
  useEffect(() => {
    if (state.ok && state.message) onDone();
  }, [state, onDone]);

  function chooseRole(next: Role) {
    setRole(next);
    // Transit is not gendered, so this is the only scope that can work.
    if (next === "LOGISTICS" && scopes.includes("BOTH")) setScope("BOTH");
  }

  function prefillFromSid(value: string) {
    const trimmed = value.trim();
    if (trimmed === "") {
      setLookup("idle");
      return;
    }
    startLookup(async () => {
      const person = await lookupPersonAction(trimmed);
      if (person) {
        setLookup("found");
        if (name.trim() === "") setName(person.name);
      } else {
        setLookup("missing");
      }
    });
  }

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-5"
    >
      <h2 className="text-base font-semibold text-ink">Add a volunteer</h2>
      <p className="mt-1 text-sm text-ink-soft">
        They sign in with Google using this exact address. Nothing is emailed —
        tell them yourself.
      </p>

      {state.message && !state.ok && (
        <div
          role="alert"
          className="mt-4 rounded-[--radius-control] border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
        >
          {state.message}
        </div>
      )}

      <div className="mt-4 space-y-4">
        <Field label="Google email address" error={state.fields?.["email"]}>
          <input
            name="email"
            type="email"
            required
            autoComplete="off"
            inputMode="email"
            placeholder="name@gmail.com"
            className={inputClass}
          />
        </Field>

        <Field
          label="SID"
          optional
          hint="Only to fill in their name and record who this is. Not required to sign in."
          error={state.fields?.["sid"]}
        >
          <input
            name="sid"
            value={sid}
            onChange={(event) => {
              setSid(event.target.value);
              setLookup("idle");
            }}
            onBlur={(event) => prefillFromSid(event.target.value)}
            inputMode="numeric"
            maxLength={20}
            className={inputClass}
          />
          {isLooking && (
            <span className="mt-1 block text-sm text-ink-soft">Looking up…</span>
          )}
          {!isLooking && lookup === "missing" && (
            <span className="mt-1 block text-sm text-ink-soft">
              No one in the directory has that SID. You can still add them — type
              the name yourself.
            </span>
          )}
        </Field>

        <Field label="Name" error={state.fields?.["name"]} optional>
          <input
            name="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            className={inputClass}
          />
        </Field>

        <AccessFields
          roles={roles}
          scopes={scopes}
          role={role}
          scope={scope}
          onRole={chooseRole}
          onScope={setScope}
          blocker={blocker}
        />
      </div>

      <div className="mt-5 flex gap-3">
        <Submit label="Add volunteer" blocked={blocker !== null} />
        <button
          type="button"
          onClick={onDone}
          className="flex min-h-12 items-center rounded-[--radius-control] border border-line px-5 text-base font-medium text-ink-soft"
        >
          Cancel
        </button>
      </div>

      <p className="mt-3 text-sm text-ink-faint">
        Audit access is never granted here — it is a separate decision, and only
        the owner can make it.
      </p>
    </form>
  );
}

function UserCard({
  user,
  roles,
  scopes,
  canGrantAuditor,
  actorRole,
}: {
  user: UserRow;
  roles: Role[];
  scopes: GenderScope[];
  canGrantAuditor: boolean;
  actorRole: Role;
}) {
  const [editing, setEditing] = useState(false);

  // Both of these are re-checked in the service; here they decide what is even
  // offered, and — more usefully — what the explanation says.
  const isElevated = user.role === "OWNER" || user.role === "ADMIN";
  const locked = user.isSelf
    ? "This is you. Nobody edits their own access — ask another owner."
    : isElevated && actorRole !== "OWNER"
      ? "Only an owner can change an owner or admin."
      : null;

  return (
    <li className="rounded-[--radius-card] border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">
            {user.name ?? user.email}
            {user.isSelf && (
              <span className="ml-2 text-sm font-normal text-ink-faint">you</span>
            )}
          </p>
          {user.name && (
            <p className="truncate text-sm text-ink-soft">{user.email}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Chip>{ROLE_LABELS[user.role]}</Chip>
            <Chip>{SCOPE_SHORT[user.genderScope]}</Chip>
            {user.isAuditor && <Chip tone="warn">Auditor</Chip>}
            {!user.isActive && <Chip tone="danger">Deactivated</Chip>}
          </div>
        </div>

        {!locked && (
          <button
            type="button"
            onClick={() => setEditing((open) => !open)}
            aria-expanded={editing}
            className="min-h-11 shrink-0 rounded-[--radius-control] border border-line px-3.5 text-sm font-medium text-ink-soft"
          >
            {editing ? "Close" : "Manage"}
          </button>
        )}
      </div>

      {locked && <p className="mt-3 text-sm text-ink-faint">{locked}</p>}

      {editing && !locked && (
        <div className="mt-4 space-y-4 border-t border-line pt-4">
          <EditAccess user={user} roles={roles} scopes={scopes} />

          {canGrantAuditor && <AuditorToggle user={user} />}

          <ActiveToggle user={user} />
        </div>
      )}
    </li>
  );
}

function EditAccess({
  user,
  roles,
  scopes,
}: {
  user: UserRow;
  roles: Role[];
  scopes: GenderScope[];
}) {
  const [state, formAction] = useActionState(updateAccessAction, IDLE);
  const [role, setRole] = useState<Role>(user.role);
  const [scope, setScope] = useState<GenderScope>(user.genderScope);

  const blocker = blockerFor(role, scopes);
  const unchanged = role === user.role && scope === user.genderScope;

  function chooseRole(next: Role) {
    setRole(next);
    if (next === "LOGISTICS" && scopes.includes("BOTH")) setScope("BOTH");
  }

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="userId" value={user.id} />

      <Banner state={state} />

      <AccessFields
        roles={roles}
        scopes={scopes}
        role={role}
        scope={scope}
        onRole={chooseRole}
        onScope={setScope}
        blocker={blocker}
      />

      <Submit
        label={unchanged ? "No changes" : "Save access"}
        blocked={blocker !== null || unchanged}
      />
    </form>
  );
}

function AuditorToggle({ user }: { user: UserRow }) {
  const [state, formAction] = useActionState(setAuditorAction, IDLE);
  const next = !user.isAuditor;

  return (
    <form action={formAction} className="border-t border-line pt-4">
      <input type="hidden" name="userId" value={user.id} />
      <input type="hidden" name="isAuditor" value={String(next)} />

      <p className="text-sm font-medium text-ink">Audit access</p>
      <p className="mt-1 text-sm text-ink-soft">
        {user.isAuditor
          ? "They can read the audit log, including every phone number reveal."
          : "The audit log records who looked up whose contact details. Grant this only if they need to review it."}
      </p>

      <Banner state={state} />

      <SecondaryButton
        label={user.isAuditor ? "Revoke audit access" : "Grant audit access"}
      />
    </form>
  );
}

function ActiveToggle({ user }: { user: UserRow }) {
  const [state, formAction] = useActionState(setActiveAction, IDLE);
  const [confirming, setConfirming] = useState(false);
  const next = !user.isActive;

  if (user.isActive && !confirming) {
    return (
      <div className="border-t border-line pt-4">
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="min-h-11 rounded-[--radius-control] border border-danger/40 px-4 text-sm font-medium text-danger"
        >
          Deactivate
        </button>
      </div>
    );
  }

  return (
    <form action={formAction} className="border-t border-line pt-4">
      <input type="hidden" name="userId" value={user.id} />
      <input type="hidden" name="isActive" value={String(next)} />

      <Banner state={state} />

      {user.isActive ? (
        <>
          <p className="text-sm text-ink">
            Deactivate {user.name ?? user.email}? They are signed out on their
            next request and cannot sign back in.
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            Everything they recorded stays. This can be undone.
          </p>
          <div className="mt-3 flex gap-3">
            <DangerButton label="Yes, deactivate" />
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="min-h-11 rounded-[--radius-control] border border-line px-4 text-sm font-medium text-ink-soft"
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <SecondaryButton label="Reactivate" />
      )}
    </form>
  );
}

function AccessFields({
  roles,
  scopes,
  role,
  scope,
  onRole,
  onScope,
  blocker,
}: {
  roles: Role[];
  scopes: GenderScope[];
  role: Role;
  scope: GenderScope;
  onRole: (role: Role) => void;
  onScope: (scope: GenderScope) => void;
  blocker: string | null;
}) {
  // Locked rather than hidden: seeing "Both, and why" beats a field that
  // silently vanished.
  const scopeLocked = role === "LOGISTICS" && !blocker;

  return (
    <>
      <Field label="Role">
        <select
          name="role"
          value={role}
          onChange={(event) => onRole(event.target.value as Role)}
          className={inputClass}
        >
          {roles.map((value) => (
            <option key={value} value={value}>
              {ROLE_LABELS[value]}
            </option>
          ))}
        </select>
        <span className="mt-1.5 block text-sm text-ink-soft">
          {ROLE_DETAIL[role]}
        </span>
      </Field>

      <Field label="Whose records they can see">
        <select
          name="genderScope"
          value={scope}
          onChange={(event) => onScope(event.target.value as GenderScope)}
          disabled={scopeLocked}
          className={`${inputClass} disabled:bg-surface-sunken disabled:text-ink-soft`}
        >
          {scopes.map((value) => (
            <option key={value} value={value}>
              {SCOPE_LABELS[value]}
            </option>
          ))}
        </select>
        {scopeLocked && (
          <span className="mt-1.5 block text-sm text-ink-soft">
            Fixed for logistics — transit and receiving are not gender-specific.
          </span>
        )}
      </Field>

      {blocker && (
        <p
          role="alert"
          className="rounded-[--radius-control] border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
        >
          {blocker}
        </p>
      )}
    </>
  );
}

/** Shows the result of a row-level action, success or failure. */
function Banner({ state }: { state: FormState }) {
  if (!state.message) return null;

  return (
    <p
      role={state.ok ? "status" : "alert"}
      className={`my-3 rounded-[--radius-control] p-3 text-sm ${
        state.ok
          ? "border border-ok/30 bg-ok-soft text-ok"
          : "border border-danger/30 bg-danger-soft text-danger"
      }`}
    >
      {state.message}
    </p>
  );
}

// 16px minimum — anything smaller makes iOS Safari zoom when focused.
const inputClass =
  "min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-faint";

/**
 * A visible blocking error must not leave the primary action clickable
 * (docs/invariants.md). Disabling is the whole point of the `blocked` prop.
 */
function Submit({ label, blocked }: { label: string; blocked: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || blocked}
      className="flex min-h-12 flex-1 items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-50"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

function SecondaryButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="mt-3 min-h-11 rounded-[--radius-control] border border-line-strong px-4 text-sm font-medium text-ink disabled:opacity-50"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

function DangerButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 rounded-[--radius-control] bg-danger px-4 text-sm font-medium text-white disabled:opacity-50"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

function Chip({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "warn" | "danger";
}) {
  const tones = {
    neutral: "border-line bg-surface-sunken text-ink-soft",
    warn: "border-warn/30 bg-warn-soft text-warn",
    danger: "border-danger/30 bg-danger-soft text-danger",
  } as const;

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function Field({
  label,
  children,
  error,
  hint,
  optional,
}: {
  label: string;
  children: React.ReactNode;
  error?: string[];
  hint?: string;
  optional?: boolean;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-ink">
        {label}
        {optional && <span className="ml-1 text-ink-faint">(optional)</span>}
      </span>
      {hint && <span className="mt-0.5 block text-sm text-ink-soft">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
      {error && error.length > 0 && (
        <span role="alert" className="mt-1 block text-sm font-medium text-danger">
          {error.join(". ")}
        </span>
      )}
    </label>
  );
}
