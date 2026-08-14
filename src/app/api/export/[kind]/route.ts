import { NextResponse } from "next/server";

import { toResult } from "@/lib/errors";
import type { ExportKind } from "@/lib/services/exports";
import { EXPORT_KINDS, generateExport } from "@/lib/services/exports";

/**
 * Export downloads (FR-114).
 *
 * A route handler rather than a server action because this returns a FILE, not
 * a UI update — the one category of thing server actions cannot do
 * (docs/16-architecture.md).
 *
 * No permission logic lives here. `generateExport` calls `requireCapability`
 * for the specific export, so a route added later that forgets a check still
 * cannot leak anything.
 */

export async function GET(
  request: Request,
  { params }: { params: Promise<{ kind: string }> },
): Promise<Response> {
  const { kind } = await params;

  if (!(EXPORT_KINDS as readonly string[]).includes(kind)) {
    return NextResponse.json({ error: "No such export." }, { status: 404 });
  }

  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");

  try {
    const result = await generateExport(kind as ExportKind, {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
    });

    return new NextResponse(new Uint8Array(result.buffer), {
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        // A stale export is a wrong export. Never cached, anywhere.
        "Cache-Control": "no-store, must-revalidate",
      },
    });
  } catch (error) {
    const result = toResult(error);
    const message = result.ok ? "Export failed." : result.message;
    const status = result.ok ? 500 : result.code === "FORBIDDEN" ? 403 : 400;

    return NextResponse.json({ error: message }, { status });
  }
}
