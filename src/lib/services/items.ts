import { z } from "zod";

import type { ItemType, Prisma } from "@/generated/prisma/client";
import { formatItemCode, parseItemCode } from "@/lib/item-code";
import { allocateItemSequence } from "@/lib/item-sequence";
import { db } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import type { ItemQuantities } from "@/lib/quantities";
import { quantitiesForItems, stockStatus } from "@/lib/quantities";
import type { StockStatus } from "@/lib/quantities";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * The item catalogue.
 *
 * An item is a code, a name and a stock count. It has no category and no
 * location: there are no racks, rows or shelf positions any more, and a prop is
 * found by the BOX it was packed into while a costume is found by its BAG.
 * Neither of those belongs on the item — a box is an allocation for one event
 * and a bag is storage shared by many — so "where is it" is answered by
 * `placesForItems`, not by a column here.
 *
 * Every mutation goes through `auditedTransaction`, whose return type makes the
 * audit payload a required argument: an un-audited change will not compile.
 */

const ITEM_SELECT = {
  id: true,
  code: true,
  type: true,
  seq: true,
  name: true,
  totalQty: true,
  damagedQty: true,
  lostQty: true,
  isActive: true,
} satisfies Prisma.ItemSelect;

type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_SELECT }>;

export interface ItemListEntry extends ItemRow {
  quantities: ItemQuantities;
  status: StockStatus;
}

/** Findable means "some container holds it". Nothing else locates anything. */
export type PlacedFilter = "all" | "unplaced" | "placed";

export interface ListItemsInput {
  search?: string;
  type?: ItemType | "all";
  placed?: PlacedFilter;
  includeInactive?: boolean;
  sort?: "name" | "code";
}

export async function listItems(input: ListItemsInput = {}): Promise<ItemListEntry[]> {
  await requireCapability("item.view");

  const where: Prisma.ItemWhereInput = {};

  if (!input.includeInactive) where.isActive = true;
  if (input.type && input.type !== "all") where.type = input.type;

  if (input.placed === "unplaced") {
    where.AND = [{ bagItems: { none: {} } }, { boxItems: { none: {} } }];
  } else if (input.placed === "placed") {
    where.OR = [{ bagItems: { some: {} } }, { boxItems: { some: {} } }];
  }

  const search = input.search?.trim();
  if (search) {
    // Typing "C-01" should find the item, not scan names for that substring.
    const asCode = parseItemCode(search);
    const filters: Prisma.ItemWhereInput[] = [
      { name: { contains: search, mode: "insensitive" } },
      { code: { contains: search, mode: "insensitive" } },
    ];
    if (asCode) filters.push({ code: formatItemCode(asCode.type, asCode.seq) });

    // AND with any container filter already set, rather than clobbering it.
    where.AND = [...(Array.isArray(where.AND) ? where.AND : []), { OR: filters }];
  }

  const items = await db.item.findMany({
    where,
    select: ITEM_SELECT,
    orderBy: input.sort === "code" ? [{ type: "asc" }, { seq: "asc" }] : [{ name: "asc" }],
  });

  const quantities = await quantitiesForItems(db, items);

  return items.map((item) => {
    const q = quantities.get(item.id)!;
    return { ...item, quantities: q, status: stockStatus(q) };
  });
}

export async function getItem(id: string): Promise<ItemListEntry | null> {
  await requireCapability("item.view");

  const item = await db.item.findUnique({ where: { id }, select: ITEM_SELECT });
  if (!item) return null;

  const q = (await quantitiesForItems(db, [item])).get(item.id)!;
  return { ...item, quantities: q, status: stockStatus(q) };
}

export const createItemSchema = z.object({
  type: z.enum(["PROP", "COSTUME"]),
  name: z.string().trim().min(1, "Name is required").max(200),
  totalQty: z.coerce.number().int().min(0, "Quantity cannot be negative"),
});

export type CreateItemInput = z.infer<typeof createItemSchema>;

export async function createItem(input: CreateItemInput): Promise<ItemRow> {
  const actor = await requireCapability("item.manage");
  const data = createItemSchema.parse(input);

  return auditedTransaction(actor, async (tx) => {
    const seq = await allocateItemSequence(tx, data.type);
    const code = formatItemCode(data.type, seq);

    const item = await tx.item.create({
      data: { code, type: data.type, seq, name: data.name, totalQty: data.totalQty },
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
    const before = await tx.item.findUnique({ where: { id: data.id }, select: ITEM_SELECT });
    if (!before) throw new ServiceError("NOT_FOUND", "Item not found");

    /**
     * `totalQty` must never drop below what is already out, damaged or lost.
     * Below that floor availability goes negative, which means the system is
     * denying the existence of stock somebody is physically holding.
     */
    if (data.totalQty !== undefined && data.totalQty < before.totalQty) {
      const onLoan = await tx.checkoutLine.aggregate({
        where: {
          itemId: data.id,
          transaction: { status: { in: ["AWAITING_HANDOVER", "COMPLETED"] } },
        },
        _sum: { qty: true, verifiedReturnedQty: true },
      });
      const out = (onLoan._sum.qty ?? 0) - (onLoan._sum.verifiedReturnedQty ?? 0);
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
        ...(data.totalQty !== undefined && { totalQty: data.totalQty }),
      },
      select: ITEM_SELECT,
    });

    return {
      result: item,
      audit: {
        action: "ITEM_UPDATED",
        entityType: "Item",
        entityId: item.id,
        summary: `Updated ${item.code} — ${item.name}`,
        data: {
          before: { name: before.name, totalQty: before.totalQty },
          after: { name: item.name, totalQty: item.totalQty },
        },
      },
    };
  });
}
