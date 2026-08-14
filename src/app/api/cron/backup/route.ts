import { NextResponse } from "next/server";

import { runBackup } from "@/lib/services/backup";

/**
 * The 15-minute Sheet mirror (FR-113).
 *
 * Authenticated by `CRON_SECRET`, not by a session — there is no user here.
 * Vercel Cron sends the secret as a bearer token; the manual trigger in the
 * runbook uses the same header.
 *
 * `maxDuration` is raised because this writes several thousand rows over the
 * network. The People tab is skipped when the directory has not changed, which
 * is what keeps a full run comfortably inside it.
 */

export const maxDuration = 300;
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const secret = process.env["CRON_SECRET"];

  // No secret configured means no authentication is possible. Refuse rather
  // than run — an open endpoint that rewrites the backup is worse than a
  // backup that did not run.
  if (!secret || secret.trim() === "") {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured." },
      { status: 503 },
    );
  }

  const authorization = request.headers.get("authorization");
  if (authorization !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  try {
    const result = await runBackup();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Backup failed.";
    // Already recorded as a FAILURE audit row by runBackup; this is for the
    // cron dashboard, which only reads status codes.
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/** Vercel Cron issues GET. Same path, same guard. */
export async function GET(request: Request): Promise<Response> {
  return POST(request);
}
