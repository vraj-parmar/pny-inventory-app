import Link from "next/link";

import { PlaceLabel } from "@/components/place-label";
import { placesForItems } from "@/lib/services/entitlements";
import { EmptyState } from "@/components/states";
import { StockStatusChip } from "@/components/status-chip";
import type { ItemType } from "@/generated/prisma/client";
import { hasCapability } from "@/lib/capabilities";
import type { LocationFilter } from "@/lib/services/items";
import { listCategories, listItems } from "@/lib/services/items";
import { requireUser } from "@/lib/service";

/**
 * Inventory list (FR — item.view).
 *
 * Filters are plain GET form fields rather than client state: the whole screen
 * is server-rendered, works without JavaScript, and every filtered view is a
 * shareable URL — which is what makes dashboard tiles able to link straight
 * into a filtered list (FR-102).
 */

export const metadata = { title: "Inventory · PNY Inventory" };

interface SearchParams {
  q?: string;
  type?: string;
  category?: string;
  located?: string;
  sort?: string;
}

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const user = await requireUser();

  const type = (params.type === "PROP" || params.type === "COSTUME"
    ? params.type
    : "all") as ItemType | "all";
  const located = (["missing", "set"].includes(params.located ?? "")
    ? params.located
    : "all") as LocationFilter;
  const sort = (["name", "code"].includes(params.sort ?? "")
    ? params.sort
    : "name") as "name" | "code";

  const [items, categories] = await Promise.all([
    listItems({
      search: params.q,
      type,
      category: params.category || undefined,
      located,
      sort,
    }),
    listCategories(),
  ]);

  // Where each one physically is, now that racks and rows are gone.
  const places = await placesForItems(items.map((item) => item.id));

  const canManage = hasCapability(user, "item.manage");
  const filtersActive =
    Boolean(params.q) || type !== "all" || located !== "all" || Boolean(params.category);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">Inventory</h1>
          <p className="mt-1 text-sm text-ink-soft">
            {items.length} {items.length === 1 ? "item" : "items"}
            {filtersActive && " matching"}
          </p>
        </div>
        {canManage && (
          <Link
            href="/inventory/new"
            className="flex min-h-11 items-center rounded-control bg-brand px-4 text-sm font-medium text-white"
          >
            Add item
          </Link>
        )}
      </header>

      <form method="get" className="mb-5 space-y-3">
        <div className="relative">
          <input
            type="search"
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Search code, name or category"
            aria-label="Search inventory"
            className="min-h-12 w-full rounded-control border border-line bg-surface px-4 text-base text-ink placeholder:text-ink-faint"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <Select name="type" label="Type" defaultValue={type}>
            <option value="all">All types</option>
            <option value="PROP">Props</option>
            <option value="COSTUME">Costumes</option>
          </Select>

          <Select name="category" label="Category" defaultValue={params.category ?? ""}>
            <option value="">All categories</option>
            {categories.map((category) => (
              <option key={category} value={category}>
                {category}
              </option>
            ))}
          </Select>

          <Select name="located" label="Where" defaultValue={located}>
            <option value="all">Anywhere</option>
            <option value="missing">Not in a box or bag</option>
            <option value="set">In a box or bag</option>
          </Select>

          <Select name="sort" label="Sort" defaultValue={sort}>
            <option value="name">By name</option>
            <option value="code">By code</option>

          </Select>

          <button
            type="submit"
            className="min-h-11 rounded-control bg-ink px-4 text-sm font-medium text-white"
          >
            Apply
          </button>

          {filtersActive && (
            <Link
              href="/inventory"
              className="flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      {items.length === 0 ? (
        <EmptyState
          title={filtersActive ? "No items match those filters" : "No items yet"}
          detail={
            filtersActive
              ? "Try clearing the filters, or search for a different code or name."
              : "Items arrive by importing the catalogue, or can be added one at a time."
          }
          {...(canManage && !filtersActive
            ? { action: { href: "/inventory/new", label: "Add the first item" } }
            : {})}
        />
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id}>
              <Link
                href={`/inventory/${item.id}`}
                className="flex items-start gap-3 rounded-card border border-line bg-surface p-4 transition-colors hover:bg-surface-sunken"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="tabular font-mono text-sm font-semibold text-brand">
                      {item.code}
                    </span>
                    <StockStatusChip status={item.status} />
                  </div>
                  <p className="mt-1 truncate font-medium text-ink">{item.name}</p>
                  <PlaceLabel
                    boxes={places.get(item.id)?.boxes ?? []}
                    bags={places.get(item.id)?.bags ?? []}
                    className="mt-0.5 block"
                  />
                </div>

                <div className="shrink-0 text-right">
                  <p className="tabular text-2xl font-semibold leading-none text-ink">
                    {item.quantities.available}
                  </p>
                  <p className="mt-1 text-xs text-ink-faint">
                    of {item.quantities.totalQty}
                  </p>
                  {item.quantities.onLoan > 0 && (
                    <p className="tabular mt-1 text-xs text-info">
                      {item.quantities.onLoan} out
                    </p>
                  )}
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Select({
  name,
  label,
  defaultValue,
  children,
}: {
  name: string;
  label: string;
  defaultValue: string;
  children: React.ReactNode;
}) {
  return (
    <select
      name={name}
      aria-label={label}
      defaultValue={defaultValue}
      className="min-h-11 rounded-control border border-line bg-surface px-3 text-sm text-ink"
    >
      {children}
    </select>
  );
}
