import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";
import type { AuditInput } from "@/lib/audit";
import { db } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import { compareLocation } from "@/lib/location";
import { requireCapability } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * Transit and Paris receiving (docs/11-flow-transit.md, FR-84/FR-85).
 *
 * Receiving is the only part of transit tracking the event genuinely cannot
 * open without: it is where the digital record meets the physical tent, and
 * where every item gets the rack/row/box a pick-list will send a volunteer to.
 *
 * All of this requires gender scope BOTH — items are not gendered, so partial
 * scope has no meaning here (FR-06). The capability matrix enforces it.
 */

const SHIPMENT_SELECT = {
  id: true,
  reference: true,
  mode: true,
  leg: true,
  origin: true,
  destination: true,
  plannedDepartureDate: true,
  plannedArrivalDate: true,
  departedAt: true,
  arrivedAt: true,
  status: true,
  notes: true,
  createdAt: true,
} satisfies Prisma.ShipmentSelect;

export type ShipmentRow = Prisma.ShipmentGetPayload<{ select: typeof SHIPMENT_SELECT }>;

export interface ShipmentLineView {
  id: string;
  itemId: string;
  code: string;
  name: string;
  expectedQty: number;
  receivedQty: number | null;
  discrepancyNote: string | null;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
  /** The item's stock before this shipment is applied. */
  currentTotalQty: number;
}

export interface ShipmentDetail extends ShipmentRow {
  lines: ShipmentLineView[];
  counted: number;
  total: number;
}

export async function listShipments(status?: "open" | "all"): Promise<
  Array<ShipmentRow & { lineCount: number; countedCount: number }>
> {
  await requireCapability("transit.view");

  const shipments = await db.shipment.findMany({
    where: status === "all" ? {} : { status: { not: "RECEIVED" } },
    select: { ...SHIPMENT_SELECT, lines: { select: { receivedQty: true } } },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
  });

  return shipments.map(({ lines, ...shipment }) => ({
    ...shipment,
    lineCount: lines.length,
    countedCount: lines.filter((line) => line.receivedQty !== null).length,
  }));
}

export async function getShipment(id: string): Promise<ShipmentDetail | null> {
  await requireCapability("transit.view");

  const shipment = await db.shipment.findUnique({
    where: { id },
    select: {
      ...SHIPMENT_SELECT,
      lines: {
        select: {
          id: true,
          itemId: true,
          expectedQty: true,
          receivedQty: true,
          discrepancyNote: true,
          item: {
            select: {
              code: true,
              name: true,
              totalQty: true,
              rack: true,
              rowLetter: true,
              box: true,
            },
          },
        },
      },
    },
  });

  if (!shipment) return null;

  const { lines, ...rest } = shipment;

  const view: ShipmentLineView[] = lines.map((line) => ({
    id: line.id,
    itemId: line.itemId,
    code: line.item.code,
    name: line.item.name,
    expectedQty: line.expectedQty,
    receivedQty: line.receivedQty,
    discrepancyNote: line.discrepancyNote,
    rack: line.item.rack,
    rowLetter: line.item.rowLetter,
    box: line.item.box,
    currentTotalQty: line.item.totalQty,
  }));

  // Walking order — receiving is done on foot, rack by rack.
  view.sort(compareLocation);

  return {
    ...rest,
    lines: view,
    counted: view.filter((line) => line.receivedQty !== null).length,
    total: view.length,
  };
}

export const createShipmentSchema = z.object({
  reference: z.string().trim().min(1, "Give it a reference").max(120),
  mode: z.enum(["CONTAINER", "VEHICLE", "AIR", "HAND_CARRY"]),
  leg: z.enum(["ARRIVE_LONDON", "LONDON_TO_PARIS", "ARRIVE_PARIS", "OUTBOUND_FROM_PARIS"]),
  notes: z.string().trim().max(2000).optional(),
});

const LEG_ROUTE: Record<
  z.infer<typeof createShipmentSchema>["leg"],
  { origin: "INDIA" | "USA" | "LONDON" | "PARIS"; destination: "INDIA" | "USA" | "LONDON" | "PARIS" }
> = {
  ARRIVE_LONDON: { origin: "INDIA", destination: "LONDON" },
  LONDON_TO_PARIS: { origin: "LONDON", destination: "PARIS" },
  ARRIVE_PARIS: { origin: "INDIA", destination: "PARIS" },
  OUTBOUND_FROM_PARIS: { origin: "PARIS", destination: "LONDON" },
};

export async function createShipment(
  input: z.infer<typeof createShipmentSchema>,
): Promise<ShipmentRow> {
  const actor = await requireCapability("transit.manage");
  const data = createShipmentSchema.parse(input);
  const route = LEG_ROUTE[data.leg];

  return auditedTransaction(actor, async (tx) => {
    const shipment = await tx.shipment.create({
      data: {
        reference: data.reference,
        mode: data.mode,
        leg: data.leg,
        origin: route.origin,
        destination: route.destination,
        notes: data.notes ?? null,
      },
      select: SHIPMENT_SELECT,
    });

    return {
      result: shipment,
      audit: {
        action: "SHIPMENT_CREATED",
        entityType: "Shipment",
        entityId: shipment.id,
        summary: `Created shipment "${shipment.reference}" (${shipment.leg})`,
        data: { reference: shipment.reference, leg: shipment.leg, mode: shipment.mode },
      },
    };
  });
}

/** Adds an item to the manifest, or updates its expected quantity. */
export async function setManifestLine(input: {
  shipmentId: string;
  itemId: string;
  expectedQty: number;
}): Promise<void> {
  const actor = await requireCapability("transit.manage");

  const parsed = z
    .object({
      shipmentId: z.string().min(1),
      itemId: z.string().min(1),
      expectedQty: z.coerce.number().int().min(0),
    })
    .parse(input);

  await auditedTransaction(actor, async (tx) => {
    const shipment = await tx.shipment.findUnique({
      where: { id: parsed.shipmentId },
      select: { id: true, reference: true, status: true },
    });
    if (!shipment) throw new ServiceError("NOT_FOUND", "Shipment not found");
    if (shipment.status === "RECEIVED") {
      throw new ServiceError(
        "INVALID_STATE",
        "This shipment has been received — its manifest can no longer change.",
      );
    }

    const item = await tx.item.findUnique({
      where: { id: parsed.itemId },
      select: { code: true, name: true },
    });
    if (!item) throw new ServiceError("NOT_FOUND", "Item not found");

    await tx.shipmentLine.upsert({
      where: {
        shipmentId_itemId: { shipmentId: parsed.shipmentId, itemId: parsed.itemId },
      },
      create: {
        shipmentId: parsed.shipmentId,
        itemId: parsed.itemId,
        expectedQty: parsed.expectedQty,
      },
      update: { expectedQty: parsed.expectedQty },
    });

    return {
      result: undefined,
      audit: {
        action: "SHIPMENT_UPDATED",
        entityType: "Shipment",
        entityId: parsed.shipmentId,
        summary: `Manifest: ${item.code} expected ${parsed.expectedQty} on "${shipment.reference}"`,
      },
    };
  });
}

export const recordLineSchema = z.object({
  lineId: z.string().min(1),
  receivedQty: z.coerce.number().int().min(0, "Cannot be negative"),
  discrepancyNote: z.string().trim().max(500).optional(),
  rack: z.coerce.number().int().min(0).nullable().optional(),
  rowLetter: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]$/, "Row must be a single letter")
    .nullable()
    .optional(),
  box: z.coerce.number().int().min(0).nullable().optional(),
});

/**
 * Records the physical count and location for one manifest line (FR-84).
 *
 * Does NOT move stock — that happens once at `completeReceiving`, so a
 * half-counted shipment never leaves the tent's numbers in an intermediate
 * state. Locations are applied immediately, because knowing where something is
 * is useful the moment it is on a shelf.
 */
export async function recordReceivedLine(
  input: z.infer<typeof recordLineSchema>,
): Promise<void> {
  const actor = await requireCapability("receiving.perform");
  const data = recordLineSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const line = await tx.shipmentLine.findUnique({
      where: { id: data.lineId },
      select: {
        id: true,
        expectedQty: true,
        shipment: { select: { id: true, reference: true, status: true } },
        item: { select: { id: true, code: true } },
      },
    });
    if (!line) throw new ServiceError("NOT_FOUND", "Line not found");

    if (line.shipment.status === "RECEIVED") {
      throw new ServiceError(
        "INVALID_STATE",
        "This shipment has already been received. Use a stock adjustment to correct it.",
      );
    }

    const discrepancy = data.receivedQty !== line.expectedQty;
    const note = data.discrepancyNote?.trim() ?? "";

    // A silent difference is the beginning of a stock count nobody trusts.
    if (discrepancy && note === "") {
      throw new ServiceError(
        "VALIDATION_FAILED",
        `Expected ${line.expectedQty} but counted ${data.receivedQty}. Say why before saving.`,
        { discrepancyNote: ["Required when the count differs from the manifest"] },
      );
    }

    await tx.shipmentLine.update({
      where: { id: data.lineId },
      data: {
        receivedQty: data.receivedQty,
        discrepancyNote: discrepancy ? note : null,
        receivedAt: new Date(),
        receivedByUserId: actor.id,
      },
    });

    // Location is useful the moment the box is on a shelf, so apply it now.
    if (data.rack !== undefined || data.rowLetter !== undefined || data.box !== undefined) {
      await tx.item.update({
        where: { id: line.item.id },
        data: {
          ...(data.rack !== undefined && { rack: data.rack }),
          ...(data.rowLetter !== undefined && { rowLetter: data.rowLetter }),
          ...(data.box !== undefined && { box: data.box }),
        },
      });
    }

    const audit: AuditInput[] = [
      {
        action: "ITEM_LOCATION_SET",
        entityType: "Item",
        entityId: line.item.id,
        summary: `Received ${data.receivedQty} of ${line.item.code} on "${line.shipment.reference}"`,
        data: {
          expectedQty: line.expectedQty,
          receivedQty: data.receivedQty,
          rack: data.rack ?? null,
          rowLetter: data.rowLetter ?? null,
          box: data.box ?? null,
        },
      },
    ];

    // A discrepancy is its own event: "what did we expect and what turned up"
    // is a question asked long after the receiving session is forgotten.
    if (discrepancy) {
      audit.push({
        action: "SHIPMENT_DISCREPANCY_RECORDED",
        entityType: "Shipment",
        entityId: line.shipment.id,
        summary: `${line.item.code}: expected ${line.expectedQty}, counted ${data.receivedQty} — ${note}`,
        data: { expectedQty: line.expectedQty, receivedQty: data.receivedQty, note },
      });
    }

    return { result: undefined, audit };
  });
}

/**
 * Completes receiving: the counted stock becomes tent stock (FR-84).
 *
 * `RECEIVED` is TERMINAL. Movement confirmations before this are just ticks and
 * undoing them is harmless, but this step sets real quantities. Unwinding it
 * would silently alter stock underneath live loans, so corrections go through
 * an explicit, audited stock adjustment instead.
 *
 * Received quantities ADD to the item's total, because an item can arrive
 * across several shipments. The screen shows the resulting total before you
 * confirm, so it is never a surprise.
 */
export async function completeReceiving(shipmentId: string): Promise<void> {
  const actor = await requireCapability("receiving.perform");

  await auditedTransaction(actor, async (tx) => {
    const shipment = await tx.shipment.findUnique({
      where: { id: shipmentId },
      select: {
        id: true,
        reference: true,
        status: true,
        lines: {
          select: {
            id: true,
            itemId: true,
            expectedQty: true,
            receivedQty: true,
            item: { select: { code: true, totalQty: true } },
          },
        },
      },
    });

    if (!shipment) throw new ServiceError("NOT_FOUND", "Shipment not found");

    // Re-read inside the transaction: a second tab could have completed it.
    if (shipment.status === "RECEIVED") {
      throw new ServiceError("INVALID_STATE", "This shipment has already been received.");
    }
    if (shipment.lines.length === 0) {
      throw new ServiceError("INVALID_STATE", "There is nothing on this manifest.");
    }

    const uncounted = shipment.lines.filter((line) => line.receivedQty === null);
    if (uncounted.length > 0) {
      throw new ServiceError(
        "INVALID_STATE",
        `${uncounted.length} item${uncounted.length === 1 ? " has" : "s have"} not been counted yet.`,
      );
    }

    await lockItems(tx, shipment.lines.map((line) => line.itemId));

    let unitsAdded = 0;
    for (const line of shipment.lines) {
      const received = line.receivedQty ?? 0;
      unitsAdded += received;
      if (received === 0) continue;
      await tx.item.update({
        where: { id: line.itemId },
        data: { totalQty: { increment: received } },
      });
    }

    await tx.shipment.update({
      where: { id: shipmentId },
      data: {
        status: "RECEIVED",
        arrivedAt: shipment.status === "ARRIVED" ? undefined : new Date(),
        arrivedByUserId: actor.id,
      },
    });

    const discrepancies = shipment.lines.filter(
      (line) => line.receivedQty !== line.expectedQty,
    ).length;

    return {
      result: undefined,
      audit: {
        action: "SHIPMENT_RECEIVED",
        entityType: "Shipment",
        entityId: shipmentId,
        summary: `Received "${shipment.reference}": ${shipment.lines.length} items, ${unitsAdded} units into the tent${discrepancies > 0 ? `, ${discrepancies} discrepancy(ies)` : ""}`,
        data: {
          reference: shipment.reference,
          lines: shipment.lines.length,
          unitsAdded,
          discrepancies,
        },
      },
    };
  });
}
