import { z } from "zod";

import type { ItemType, Prisma } from "@/generated/prisma/client";
import { formatItemCode, parseItemCode } from "@/lib/item-code";
import { allocateItemSequence } from "@/lib/item-sequence";
import { db } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import { compareLocation } from "@/lib/location";
import type { ItemQuantities } from "@/lib/quantities";
import { quantitiesForItems, stockStatus } from "@/lib/quantities";
import type { StockStatus } from "@/lib/quantities";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Item catalogue operations (docs/15-api-operations.md).
 *
 * Every mutation goes through `auditedTransaction`, whose return type makes the
 * audit payload a required field — an un-audited change here will not compile.
 */

const ITEM_SELECT = {
  id: true,
  code: true,
  type: true,
  seq: true,
  name: true,
  description: true,
  category: true,
  photoUrl: true,
  totalQty: true,
  rack: true,
  rowLetter: true,
  box: true,
  origin: true,
  damagedQty: true,
  lostQty: true,
  isActive: true,
} satisfies Prisma.ItemSelect;

type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_SELECT }>;

export interface ItemListEntry extends ItemRow {
  quantities: ItemQuantities;
  status: StockStatus;
}

export type LocationFilter = "all" | "missing" | "set";

export interface ListItemsInput {
  search?: string;
  type?: ItemType | "all";
  category?: string;
  located?: LocationFilter;
  includeInactive?: boolean;
  /** Walking order (rack → row → box) rather than alphabetical. */
  sort?: "name" | "code" | "location";
}

export async function listItems(input: ListItemsInput = {}): Promise<ItemListEntry[]> {
  await requireCapability("item.view");

  const where: Prisma.ItemWhereInput = {};

  if (!input.includeInactive) where.isActive = true;
  if (input.type && input.type !== "all") where.type = input.type;
  if (input.category) where.category = input.category;

  /**
   * Findable now means "in a container". Racks and rows are gone, so an item
   * is locatable exactly when some box or bag holds it.
   */
  if (input.located === "missing") {
    where.AND = [{ bagItems: { none: {} } }, { boxItems: { none: {} } }];
  } else if (input.located === "set") {
    where.OR = [{ bagItems: { some: {} } }, { boxItems: { some: {} } }];
  }

  const search = input.search?.trim();
  if (search) {
    // Typing "C-01" should find the item, not scan names for that substring.
    const asCode = parseItemCode(search);
    const filters: Prisma.ItemWhereInput[] = [
      { name: { contains: search, mode: "insensitive" } },
      { category: { contains: search, mode: "insensitive" } },
      { code: { contains: search, mode: "insensitive" } },
    ];
    if (asCode) {
      filters.push({ type: asCode.type, seq: asCode.seq });
    }
    where.AND = [...(Array.isArray(where.AND) ? where.AND : []), { OR: filters }];
  }

  const items = await db.item.findMany({
    where,
    select: ITEM_SELECT,
    orderBy: input.sort === "code" ? [{ type: "asc" }, { seq: "asc" }] : [{ name: "asc" }],
    take: 500,
  });

  const quantities = await quantitiesForItems(db, items);

  const entries = items.map((item) => {
    const q = quantities.get(item.id) ?? {
      totalQty: item.totalQty,
      onLoan: 0,
      damagedQty: item.damagedQty,
      lostQty: item.lostQty,
      available: item.totalQty - item.damagedQty - item.lostQty,
    };
    return { ...item, quantities: q, status: stockStatus(q) };
  });

  if (input.sort === "location") {
    entries.sort(compareLocation);
  }

  return entries;
}

export async function getItem(id: string): Promise<ItemListEntry | null> {
  await requireCapability("item.view");

  const item = await db.item.findUnique({ where: { id }, select: ITEM_SELECT });
  if (!item) return null;

  const quantities = await quantitiesForItems(db, [item]);
  const q = quantities.get(item.id);
  if (!q) return null;

  return { ...item, quantities: q, status: stockStatus(q) };
}

export const createItemSchema = z.object({
  type: z.enum(["PROP", "COSTUME"]),
  name: z.string().trim().min(1, "Name is required").max(200),
  category: z.string().trim().max(100).optional(),
  description: z.string().trim().max(2000).optional(),
  totalQty: z.coerce.number().int().min(0, "Quantity cannot be negative"),
  origin: z.enum(["INDIA", "USA", "LONDON", "PARIS"]),
  rack: z.coerce.number().int().min(0).nullable().optional(),
  rowLetter: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]$/, "Row must be a single letter")
    .nullable()
    .optional(),
  box: z.coerce.number().int().min(0).nullable().optional(),
  photoUrl: z.url().nullable().optional().or(z.literal("")),
});

export type CreateItemInput = z.infer<typeof createItemSchema>;

export async function createItem(input: CreateItemInput): Promise<ItemRow> {
  const actor = await requireCapability("item.manage");
  const data = createItemSchema.parse(input);

  return auditedTransaction(actor, async (tx) => {
    const seq = await allocateItemSequence(tx, data.type);
    const code = formatItemCode(data.type, seq);

    const item = await tx.item.create({
      data: {
        code,
        type: data.type,
        seq,
        name: data.name,
        category: data.category || null,
        description: data.description || null,
        totalQty: data.totalQty,
        origin: data.origin,
        rack: data.rack ?? null,
        rowLetter: data.rowLetter ?? null,
        box: data.box ?? null,
        photoUrl: data.photoUrl || null,
      },
      select: ITEM_SELECT,
    });

    return {
      result: item,
      audit: {
        action: "ITEM_CREATED",
        entityType: "Item",
        entityId: item.id,
        summary: `Created ${item.code} — ${item.name} (qty ${item.totalQty})`,
        data: { code: item.code, name: item.name, totalQty: item.totalQty },
      },
    };
  });
}

export const updateItemSchema = createItemSchema.partial().extend({
  id: z.string().min(1),
});

export type UpdateItemInput = z.infer<typeof updateItemSchema>;

export async function updateItem(input: UpdateItemInput): Promise<ItemRow> {
  const actor = await requireCapability("item.manage");
  const data = updateItemSchema.parse(input);

  return auditedTransaction(actor, async (tx) => {
    const before = await tx.item.findUnique({
      where: { id: data.id },
      select: ITEM_SELECT,
    });
    if (!before) throw new ServiceError("NOT_FOUND", "Item not found");

    // totalQty must never drop below what is already out — that would make
    // availability negative and mean stock exists that the system denies.
    if (data.totalQty !== undefined && data.totalQty < before.totalQty) {
      const onLoan = await tx.checkoutLine.aggregate({
        where: {
          itemId: data.id,
          transaction: { status: { in: ["AWAITING_HANDOVER", "COMPLETED"] } },
        },
        _sum: { qty: true, verifiedReturnedQty: true },
      });
      const out =
        (onLoan._sum.qty ?? 0) - (onLoan._sum.verifiedReturnedQty ?? 0);
      const floor = out + before.damagedQty + before.lostQty;

      if (data.totalQty < floor) {
        throw new ServiceError(
          "VALIDATION_FAILED",
          `Cannot reduce total below ${floor}: ${out} on loan, ${before.damagedQty} damaged, ${before.lostQty} lost.`,
          { totalQty: [`Minimum is ${floor}`] },
        );
      }
    }

    const item = await tx.item.update({
      where: { id: data.id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.category !== undefined && { category: data.category || null }),
        ...(data.description !== undefined && { description: data.description || null }),
        ...(data.totalQty !== undefined && { totalQty: data.totalQty }),
        ...(data.origin !== undefined && { origin: data.origin }),
        ...(data.rack !== undefined && { rack: data.rack }),
        ...(data.rowLetter !== undefined && { rowLetter: data.rowLetter }),
        ...(data.box !== undefined && { box: data.box }),
        ...(data.photoUrl !== undefined && { photoUrl: data.photoUrl || null }),
      },
      select: ITEM_SELECT,
    });

    const locationChanged =
      data.rack !== undefined || data.rowLetter !== undefined || data.box !== undefined;

    return {
      result: item,
      audit: {
        action: locationChanged ? "ITEM_LOCATION_SET" : "ITEM_UPDATED",
        entityType: "Item",
        entityId: item.id,
        summary: locationChanged
          ? `Located ${item.code} at rack ${item.rack ?? "—"} row ${item.rowLetter ?? "—"} box ${item.box ?? "—"}`
          : `Updated ${item.code} — ${item.name}`,
        data: {
          before: {
            name: before.name,
            totalQty: before.totalQty,
            rack: before.rack,
            rowLetter: before.rowLetter,
            box: before.box,
          },
          after: {
            name: item.name,
            totalQty: item.totalQty,
            rack: item.rack,
            rowLetter: item.rowLetter,
            box: item.box,
          },
        },
      },
    };
  });
}

/** Distinct categories, for filter dropdowns. */
export async function listCategories(): Promise<string[]> {
  await requireCapability("item.view");
  const rows = await db.item.findMany({
    where: { isActive: true, category: { not: null } },
    distinct: ["category"],
    select: { category: true },
    orderBy: { category: "asc" },
  });
  return rows.map((row) => row.category).filter((c): c is string => c !== null);
}
