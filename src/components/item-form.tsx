"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import type { FormState } from "@/app/(app)/inventory/actions";

/**
 * Shared create/edit form for items.
 *
 * Mobile-first: 16px inputs (anything smaller makes iOS zoom on focus), numeric
 * keypads for quantity and location fields, and a full-width primary action.
 */

export interface ItemFormValues {
  id?: string;
  type: "PROP" | "COSTUME";
  name: string;
  category: string;
  description: string;
  totalQty: number;
  origin: "INDIA" | "USA" | "LONDON" | "PARIS";
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
}

const ORIGINS = [
  { value: "INDIA", label: "India (India)" },
  { value: "USA", label: "the US (USA)" },
  { value: "LONDON", label: "London" },
  { value: "PARIS", label: "Paris" },
] as const;

export function ItemForm({
  action,
  values,
  submitLabel,
  cancelHref,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  values: ItemFormValues;
  submitLabel: string;
  cancelHref: string;
}) {
  const [state, formAction] = useActionState(action, { ok: true });
  const isEdit = Boolean(values.id);

  return (
    <form action={formAction} className="space-y-5">
      {values.id && <input type="hidden" name="id" value={values.id} />}

      {state.message && !state.ok && (
        <div
          role="alert"
          className="rounded-[--radius-card] border border-danger/30 bg-danger-soft p-4 text-sm text-danger"
        >
          {state.message}
        </div>
      )}

      <Field label="Type" error={state.fields?.["type"]}>
        {isEdit ? (
          <>
            <input type="hidden" name="type" value={values.type} />
            <p className="min-h-12 content-center text-base text-ink-soft">
              {values.type === "PROP" ? "Prop" : "Costume"}
              <span className="ml-2 text-sm text-ink-faint">
                (type cannot change — it determines the code)
              </span>
            </p>
          </>
        ) : (
          <select name="type" defaultValue={values.type} className={inputClass}>
            <option value="PROP">Prop (P-000)</option>
            <option value="COSTUME">Costume (C-000)</option>
          </select>
        )}
      </Field>

      <Field label="Name" error={state.fields?.["name"]}>
        <input
          name="name"
          defaultValue={values.name}
          required
          maxLength={200}
          className={inputClass}
          placeholder="e.g. Chaniya choli (adult)"
        />
      </Field>

      <Field label="Category" error={state.fields?.["category"]} optional>
        <input
          name="category"
          defaultValue={values.category}
          maxLength={100}
          className={inputClass}
          placeholder="e.g. Folk"
        />
      </Field>

      <Field
        label="Total quantity"
        error={state.fields?.["totalQty"]}
        hint="How many units exist in total, including any on loan."
      >
        <input
          name="totalQty"
          type="number"
          inputMode="numeric"
          min={0}
          defaultValue={values.totalQty}
          required
          className={inputClass}
        />
      </Field>

      <Field label="Origin" error={state.fields?.["origin"]}>
        <select name="origin" defaultValue={values.origin} className={inputClass}>
          {ORIGINS.map((origin) => (
            <option key={origin.value} value={origin.value}>
              {origin.label}
            </option>
          ))}
        </select>
      </Field>

      <fieldset>
        <legend className="text-sm font-medium text-ink">Location in the tent</legend>
        <p className="mt-1 text-sm text-ink-soft">
          Leave blank if not yet placed. Usually set during receiving.
        </p>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Field label="Rack" error={state.fields?.["rack"]} compact>
            <input
              name="rack"
              type="number"
              inputMode="numeric"
              min={0}
              defaultValue={values.rack ?? ""}
              className={inputClass}
            />
          </Field>
          <Field label="Row" error={state.fields?.["rowLetter"]} compact>
            <input
              name="rowLetter"
              maxLength={1}
              defaultValue={values.rowLetter ?? ""}
              className={`${inputClass} uppercase`}
              placeholder="A"
            />
          </Field>
          <Field label="Box" error={state.fields?.["box"]} compact>
            <input
              name="box"
              type="number"
              inputMode="numeric"
              min={0}
              defaultValue={values.box ?? ""}
              className={inputClass}
            />
          </Field>
        </div>
      </fieldset>

      <Field label="Description" error={state.fields?.["description"]} optional>
        <textarea
          name="description"
          defaultValue={values.description}
          rows={3}
          maxLength={2000}
          className={`${inputClass} min-h-24 py-3`}
        />
      </Field>

      <div className="flex gap-3 pt-2">
        <SubmitButton label={submitLabel} />
        <Link
          href={cancelHref}
          className="flex min-h-12 items-center rounded-[--radius-control] border border-line px-5 text-base font-medium text-ink-soft"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}

// 16px minimum — anything smaller makes iOS Safari zoom when focused.
const inputClass =
  "min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-faint";

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex min-h-12 flex-1 items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-60"
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

function Field({
  label,
  children,
  error,
  hint,
  optional,
  compact,
}: {
  label: string;
  children: React.ReactNode;
  error?: string[];
  hint?: string;
  optional?: boolean;
  compact?: boolean;
}) {
  return (
    <label className="block">
      <span
        className={`block font-medium text-ink ${compact ? "text-xs" : "text-sm"}`}
      >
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
