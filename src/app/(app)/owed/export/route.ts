import { db } from "@/lib/db";
import { getRequestContext, writeAudit } from "@/lib/audit";
import { hasCapability } from "@/lib/capabilities";
import { requireCapability } from "@/lib/service";
import { getStillOwed, type OwedRow } from "@/lib/services/owed";

/**
 * The still-owed list, as a spreadsheet.
 *
 * A route handler rather than a server action, because this is a download —
 * the one thing actions cannot do. It answers the question the screen already
 * answers, in a form somebody can work through away from the app: who has not
 * brought their costume back.
 *
 * IT EXPORTS WHAT THE SCREEN SHOWS. Same service, same filters, same gender
 * scope. An export that quietly returned more than the page would be a way of
 * reading past a scope, so the filters are threaded through rather than
 * reimplemented.
 *
 * ONE ROW PER GARMENT, not per person. A person holding a box of eight props
 * is eight lines to tick off, and a spreadsheet is for ticking off.
 *
 * THE PHONE COLUMN IS OWNER-ONLY. Invariant 16: a number never goes into a
 * non-owner export. On screen it is fine — access to the desk is the control
 * and the number is needed to chase somebody — but a file leaves the building
 * and keeps going, so it needs the stricter test. `export.contact` is the
 * capability for exactly that, and only OWNER holds it.
 *
 * THE AUDIT ROW COUNTS, IT DOES NOT COPY. Invariant 20b: a record that
 * something left never contains what left. It says how many rows and whether
 * numbers were included, never a name, a SID or a number.
 */

export const dynamic = "force-dynamic";

/** Excel refuses to open a sheet whose name carries any of these. */
const SAFE_SHEET = "Still owed";

function fileName(today: string): string {
  return `still-owed-${today}.xlsx`;
}

export async function GET(request: Request): Promise<Response> {
  // A refusal is an ordinary answer, not a crash. `requireCapability` has
  // already written the ACCESS_DENIED row by the time it throws, so the
  // refusal is on the record either way — but letting it escape returns a 500
  // with a stack trace, which reads to the desk as "the app is broken" rather
  // than "you may not do that".
  let actor;
  try {
    actor = await requireCapability("overdue.export");
  } catch {
    return new Response("You do not have access to do that.", {
      status: 403,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const url = new URL(request.url);
  const sid = url.searchParams.get("sid") ?? "";
  const name = url.searchParams.get("name") ?? "";

  const owed = await getStillOwed({
    ...(sid ? { sid } : {}),
    ...(name ? { name } : {}),
  });

  // Only an owner may carry numbers out of the building.
  const withPhone = hasCapability(actor, "export.contact");

  const buckets: Array<[string, OwedRow[]]> = [
    ["Overdue", owed.overdue],
    ["Due today", owed.dueToday],
    ["Due tomorrow", owed.tomorrow],
    ["Later", owed.later],
  ];

  // exceljs is large and only ever needed here, so it is loaded on demand.
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "PNY Inventory";
  wb.created = new Date();

  const ws = wb.addWorksheet(SAFE_SHEET);
  ws.columns = [
    { header: "Done", key: "done", width: 7 },
    { header: "When due", key: "bucket", width: 14 },
    { header: "Days overdue", key: "days", width: 14 },
    { header: "SID", key: "sid", width: 10 },
    { header: "Name", key: "name", width: 24 },
    { header: "Gender", key: "gender", width: 9 },
    ...(withPhone ? [{ header: "Phone", key: "phone", width: 18 }] : []),
    { header: "Type", key: "type", width: 10 },
    { header: "Code", key: "code", width: 11 },
    { header: "Item", key: "item", width: 44 },
    { header: "Still owed", key: "qty", width: 11 },
    { header: "Box", key: "box", width: 12 },
    { header: "Event", key: "event", width: 18 },
    { header: "Due date", key: "due", width: 12 },
  ];

  let rowCount = 0;
  for (const [bucket, rows] of buckets) {
    for (const row of rows) {
      for (const line of row.lines) {
        ws.addRow({
          done: "",
          bucket,
          days: row.daysOverdue > 0 ? row.daysOverdue : "",
          sid: row.sid,
          name: row.personName,
          // A person is GENTS or LADIES — never the BOTH that a user's scope
          // can be, so this is not the `SCOPE_SHORT` map and must not borrow it.
          gender: row.gender === "LADIES" ? "Ladies" : "Gents",
          ...(withPhone ? { phone: row.phone ?? "no number on record" } : {}),
          type: line.type === "COSTUME" ? "Costume" : "Prop",
          code: line.code,
          item: line.name,
          qty: line.stillOwed,
          box: row.boxLabel ?? "",
          // The LINE's event, not the row's. The row's comes from the box, so
          // it is blank for every costume — which is most of this list.
          event: line.eventName ?? row.eventName ?? "",
          due: row.dueDate,
        });
        rowCount++;
      }
    }
  }

  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: "A1", to: { row: 1, column: ws.columns.length } };

  const buffer = await wb.xlsx.writeBuffer();

  const { ip, userAgent } = await getRequestContext();
  await writeAudit(db, {
    action: "EXPORT_GENERATED",
    actorUserId: actor.id,
    actorEmail: actor.email,
    entityType: "CheckoutLine",
    summary:
      `Exported the still-owed list: ${rowCount} row(s)` +
      (withPhone ? " including contact numbers" : "") +
      (sid || name ? " (filtered)" : ""),
    // Counts and flags only — never the rows themselves (invariant 20b).
    data: { rows: rowCount, withPhone, filtered: Boolean(sid || name) },
    ip,
    userAgent,
  });

  return new Response(buffer as ArrayBuffer, {
    headers: {
      "content-type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="${fileName(owed.today)}"`,
      // A list of who owes what should never be cached by a shared proxy.
      "cache-control": "no-store",
    },
  });
}
