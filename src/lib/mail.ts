import { z } from "zod";

/**
 * Outbound mail (docs/spec/13-audit-and-privacy.md).
 *
 * The first thing this app sends to a PERSON rather than to a volunteer. Three
 * rules shape the whole module:
 *
 * 1. **It never throws.** Every caller sits after a committed transaction — a
 *    check-out that happened, a temporary SID that was issued. A throw there
 *    would surface to the desk as a failed operation for work that succeeded,
 *    which is the mirror image of the rule in docs/invariants.md: *never a success toast
 *    for a request that did not land*. Showing a failure for one that DID land
 *    is just as much a lie.
 *
 * 2. **Unconfigured means skipped, never guessed.** No SMTP settings and the
 *    send is skipped and reported as such — the same stance as
 *    `BACKUP_SHEET_ID`, so a developer machine cannot mail real people.
 *
 * 3. **Nothing sensitive is logged.** Not the credentials, not the recipient,
 *    not the body. Callers audit that a message was sent; the address never
 *    reaches the audit row (invariant 20b), because that log is append-only,
 *    outlives `PersonContact`, and would survive the purge.
 */

export type MailResult =
  | { status: "sent" }
  | { status: "skipped"; reason: string }
  | { status: "failed"; error: string };

export interface MailMessage {
  to: string;
  subject: string;
  /** Plain text. Always sent, and the only body when `html` is absent. */
  text: string;
  html?: string;
}

interface MailConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
}

/**
 * A deliberately permissive check.
 *
 * The owner's rule is "if it isn't valid, skip" — so this only has to catch
 * what SMTP would reject anyway, not adjudicate RFC 5322. Rejecting an unusual
 * but working address is a person who never hears from us; accepting a bad one
 * costs a `NOTIFICATION_FAILED` row and nothing else. The lenient error is the
 * cheaper one.
 */
const address = z.string().trim().min(3).max(320).email();

export function isSendableAddress(value: string | null | undefined): boolean {
  return value !== null && value !== undefined && address.safeParse(value).success;
}

function readConfig(): MailConfig | null {
  const host = process.env["SMTP_HOST"]?.trim();
  const port = process.env["SMTP_PORT"]?.trim();
  const user = process.env["SMTP_USER"]?.trim();
  const password = process.env["SMTP_PASSWORD"]?.trim();
  const from = process.env["MAIL_FROM"]?.trim();

  if (!host || !port || !user || !password || !from) return null;

  const parsed = Number.parseInt(port, 10);
  if (Number.isNaN(parsed)) return null;

  return { host, port: parsed, user, password, from };
}

/** True when mail is configured. For a dashboard readout, never for a decision. */
export function isMailConfigured(): boolean {
  return readConfig() !== null;
}

/**
 * Sends one message.
 *
 * The transport is built per call rather than cached in a module global. On a
 * serverless runtime an instance may be frozen between invocations, and a
 * pooled SMTP connection carried across that boundary comes back dead — the
 * failure looks like an intermittent send rather than a stale socket. Building
 * it fresh costs a handshake and removes that whole class of confusion.
 */
export async function sendMail(message: MailMessage): Promise<MailResult> {
  const config = readConfig();

  if (!config) {
    return {
      status: "skipped",
      reason: "SMTP is not configured, so nothing was sent.",
    };
  }

  if (!isSendableAddress(message.to)) {
    return { status: "skipped", reason: "No usable address." };
  }

  try {
    // Imported lazily: nodemailer is only needed on a request that actually
    // sends, and it should not weigh on a cold start that never will.
    const nodemailer = (await import("nodemailer")).default;

    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      // 465 is implicit TLS; 587 upgrades via STARTTLS. Getting this backwards
      // fails with a timeout rather than a helpful error, so it is derived
      // rather than configured.
      secure: config.port === 465,
      auth: { user: config.user, pass: config.password },
    });

    await transport.sendMail({
      from: config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {}),
    });

    return { status: "sent" };
  } catch (error) {
    /**
     * The message is summarised, never echoed.
     *
     * SMTP errors quote the envelope back at you, so an unfiltered provider
     * message can carry the recipient's address into a log or an audit row.
     * Only the first line is kept, and callers must not widen this.
     */
    const raw = error instanceof Error ? error.message : "Unknown mail error";
    const firstLine = raw.split("\n")[0] ?? raw;
    const redacted = firstLine.replace(
      /[\w.+-]+@[\w-]+\.[\w.-]+/g,
      "[address removed]",
    );

    return { status: "failed", error: redacted.slice(0, 200) };
  }
}
