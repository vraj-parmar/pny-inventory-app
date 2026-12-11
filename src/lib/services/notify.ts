import type { Prisma } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { isSendableAddress, sendMail } from "@/lib/mail";

/**
 * Sending a person a message (docs/spec/13-audit-and-privacy.md).
 *
 * **Callers never handle an address.** They name a person by SID and pass the
 * words; this module resolves the address, sends, and audits. That is the whole
 * point of the shape: an address that no caller receives is an address no caller
 * can log, render, or pass on by accident.
 *
 * It never throws. Every caller sits after a committed transaction, and a throw
 * there would report a failure for work that succeeded.
 */

export type NotificationKind =
  | "TEMPORARY_SID_ISSUED"
  | "CHECKOUT_CONFIRMED"
  | "CHECKIN_CONFIRMED";

export type NotifyOutcome = "sent" | "skipped" | "failed";

export interface NotifyInput {
  /** Who it is about. The address is looked up here, never passed in. */
  sid: string;
  kind: NotificationKind;
  subject: string;
  text: string;
  html?: string;
  /**
   * The volunteer whose action caused this, when there was one.
   *
   * A confirmation follows from something somebody did at the desk, and the
   * audit row should say who. Absent for anything system-triggered.
   */
  actor?: { id: string; email: string } | undefined;
}

/**
 * Sends, and records that it sent.
 *
 * Returns the outcome so a caller can surface it, but callers are not obliged
 * to care — nothing about a check-out depends on whether the email landed.
 */
export async function notifyPerson(input: NotifyInput): Promise<NotifyOutcome> {
  const sid = input.sid.trim();

  let address: string | null = null;
  try {
    const contact = await db.person.findUnique({
      where: { sid },
      // The one place an address is read. It goes straight into sendMail and
      // is never returned to the caller.
      select: { contact: { select: { email: true } } },
    });
    address = contact?.contact?.email ?? null;
  } catch {
    // A lookup failure is not worth failing a committed check-out over.
    return "skipped";
  }

  /**
   * No usable address is a SKIP, and a skip is not audited.
   *
   * Nothing was sent and nobody was refused, so under invariant 20a there is
   * nothing to record. At an event where most people may have no address on
   * file, logging every skip would bury the sends that did happen. "How many
   * people are reachable" is a reporting question — `hasEmail` answers it.
   */
  if (!isSendableAddress(address)) return "skipped";

  const result = await sendMail({
    to: address as string,
    subject: input.subject,
    text: input.text,
    ...(input.html ? { html: input.html } : {}),
  });

  if (result.status === "skipped") return "skipped";

  /**
   * Audited OUTSIDE any transaction, on purpose.
   *
   * The mutation this follows has already committed. Attaching the audit row to
   * a transaction would mean either holding one open across an SMTP round trip
   * — on the hottest rows in the app, during the busiest operation — or rolling
   * back a real check-out because an email bounced. Neither is acceptable, and
   * this row is a record of an outbound message rather than of a state change,
   * so NFR-07's atomicity requirement does not apply to it.
   */
  const data: Prisma.InputJsonValue = {
    kind: input.kind,
    // NO address and NO body (invariant 20b). The audit log is append-only,
    // outlives PersonContact, and would otherwise become the longest-lived
    // copy of exactly the data this design keeps at arm's length.
    ...(result.status === "failed" ? { error: result.error } : {}),
  };

  try {
    await writeAudit(db, {
      action: result.status === "sent" ? "NOTIFICATION_SENT" : "NOTIFICATION_FAILED",
      outcome: result.status === "sent" ? "SUCCESS" : "FAILURE",
      ...(input.actor
        ? { actorUserId: input.actor.id, actorEmail: input.actor.email }
        : {}),
      subjectPersonSid: sid,
      summary:
        result.status === "sent"
          ? `Emailed ${describe(input.kind)} to SID ${sid}`
          : `FAILED to email ${describe(input.kind)} to SID ${sid}: ${result.error}`,
      data,
    });
  } catch {
    // Losing the audit row must not turn a sent email into a thrown error at
    // the desk. The send already happened; nothing is recoverable by failing.
  }

  return result.status === "sent" ? "sent" : "failed";
}

function describe(kind: NotificationKind): string {
  switch (kind) {
    case "TEMPORARY_SID_ISSUED":
      return "a temporary SID";
    case "CHECKOUT_CONFIRMED":
      return "a check-out confirmation";
    case "CHECKIN_CONFIRMED":
      return "a check-in confirmation";
  }
}
