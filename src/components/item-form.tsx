"use client";

import Link from "next/link";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";

import type { FormState } from "@/app/(app)/inventory/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";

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
        <Notice className="rounded-card p-4">{state.message}</Notice>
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
          <Select name="type" defaultValue={values.type}>
            <option value="PROP">Prop (P-000)</option>
            <option value="COSTUME">Costume (C-000)</option>
          </Select>
        )}
      </Field>

      <Field label="Name" error={state.fields?.["name"]}>
        <Input
          name="name"
          defaultValue={values.name}
          required
          maxLength={200}
          placeholder="e.g. Chaniya choli (adult)"
        />
      </Field>

      <Field label="Category" error={state.fields?.["category"]} optional>
        <Input
          name="category"
          defaultValue={values.category}
          maxLength={100}
          placeholder="e.g. Folk"
        />
      </Field>

      <Field
        label="Total quantity"
        error={state.fields?.["totalQty"]}
        hint="How many units exist in total, including any on loan."
      >
        <Input
          name="totalQty"
          type="number"
          inputMode="numeric"
          min={0}
          defaultValue={values.totalQty}
          required
        />
      </Field>

      <Field label="Origin" error={state.fields?.["origin"]}>
        <Select name="origin" defaultValue={values.origin}>
          {ORIGINS.map((origin) => (
            <option key={origin.value} value={origin.value}>
              {origin.label}
            </option>
          ))}
        </Select>
      </Field>

      <fieldset>
        <legend className="text-sm font-medium text-ink">Location in the tent</legend>
        <p className="mt-1 text-sm text-ink-soft">
          Leave blank if not yet placed. Usually set during receiving.
        </p>
        <div className="mt-3 grid grid-cols-3 gap-3">
          <Field label="Rack" error={state.fields?.["rack"]} compact>
            <Input
              name="rack"
              type="number"
              inputMode="numeric"
              min={0}
              defaultValue={values.rack ?? ""}
            />
          </Field>
          <Field label="Row" error={state.fields?.["rowLetter"]} compact>
            <Input
              name="rowLetter"
              maxLength={1}
              defaultValue={values.rowLetter ?? ""}
              className="uppercase"
              placeholder="A"
            />
          </Field>
          <Field label="Box" error={state.fields?.["box"]} compact>
            <Input
              name="box"
              type="number"
              inputMode="numeric"
              min={0}
              defaultValue={values.box ?? ""}
            />
          </Field>
        </div>
      </fieldset>

      <Field label="Description" error={state.fields?.["description"]} optional>
        <Textarea
          name="description"
          defaultValue={values.description}
          rows={3}
          maxLength={2000}
          className="min-h-24"
        />
      </Field>

      <div className="flex gap-3 pt-2">
        <SubmitButton label={submitLabel} />
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>
          Cancel
        </Link>
      </div>
    </form>
  );
}

function SubmitButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="flex-1">
      {pending ? "Saving…" : label}
    </Button>
  );
}
