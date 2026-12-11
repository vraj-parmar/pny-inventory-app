import type { AuditAction, AuditOutcome, Prisma } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { addDays, endOfDayInParis, startOfDayInParis, today as todayInParis } from "@/lib/dates";
import { requireCapability } from "@/lib/service";

/**
 * Reading the audit log (FR-95, docs/spec/13-audit-and-privacy.md).
 *
 * READ-ONLY, and structurally so: nothing in this module writes, and the table
 * is append-only at the database level besides. `audit.view` is checked on
 * every function — the route also 404s for non-auditors, but that is an
 * affordance and this is the boundary.
 *
 * The single most important query has a name: "everyone who viewed a phone
 * number today". If that is awkward, this screen has failed at its main job —
 * so it is a one-tap link on the overview, not a filter someone assembles.
 */

/** Groups from the taxonomy, used for filtering and the overview counts. */
export const ACTION_GROUPS = {
  auth: ["AUTH_SIGN_IN", "AUTH_SIGN_IN_DENIED", "AUTH_SIGN_OUT"],
  breaches: ["ACCESS_DENIED", "PERSON_LOOKUP_OUT_OF_SCOPE"],
  contact: ["PHONE_REVEALED", "PHONE_ADDED", "PHONE_UPDATED"],
  checkout: ["CHECKOUT_CONFIRMED", "CHECKOUT_COMPLETED", "CHECKOUT_CANCELLED"],
  checkin: [
    "RETURN_SUBMITTED",
    "RETURN_ON_BEHALF",
    "RETURN_COMPLETED",
    "RETURN_CANCELLED",
  ],
  eod: ["EOD_VERIFIED", "EOD_FAILED"],
  items: ["ITEM_CREATED", "ITEM_UPDATED", "ITEM_LOCATION_SET", "ITEM_STOCK_ADJUSTED"],
  groups: [
    "GROUP_CREATED",
    "GROUP_UPDATED",
    "GROUP_ALLOCATION_CHANGED",
    "GROUP_PACKED",
    "GROUP_LEAD_CHANGED",
  ],
  users: [
    "USER_CREATED",
    "USER_ROLE_CHANGED",
    "USER_SCOPE_CHANGED",
    "USER_DEACTIVATED",
    "AUDITOR_GRANTED",
    "AUDITOR_REVOKED",
  ],
  data: [
    "IMPORT_RUN",
    "EXPORT_GENERATED",
    "AUDIT_EXPORTED",
    "BACKUP_SYNCED",
    "RECONCILIATION_RUN",
    "RECONCILIATION_MISMATCH",
    "CONTACT_PURGED",
    "SETTING_UPDATED",
  ],
} as const satisfies Record<string, readonly AuditAction[]>;

export type ActionGroup = keyof typeof ACTION_GROUPS;

export const ACTION_GROUP_LABELS: Record<ActionGroup, string> = {
  auth: "Sign-in",
  breaches: "Permission breaches",
  contact: "Contact details",
  checkout: "Check-out",
  checkin: "Check-in",
  eod: "End-of-day",
  items: "Items",
  groups: "Groups",
  users: "Volunteers",
  data: "Data and exports",
};

export const AUDIT_PAGE_SIZE = 50;

export interface AuditEntry {
  /** BigInt in the database; a string here because JSON cannot carry BigInt. */
  id: string;
  at: Date;
  actorEmail: string | null;
  actorUserId: string | null;
  action: AuditAction;
  outcome: AuditOutcome;
  entityType: string | null;
  entityId: string | null;
  subjectPersonSid: string | null;
  summary: string;
  data: Prisma.JsonValue | null;
}

export interface AuditFilters {
  from?: string;
  to?: string;
  actorUserId?: string;
  action?: AuditAction;
  group?: ActionGroup;
  subjectSid?: string;
  outcome?: AuditOutcome;
  q?: string;
  page?: number;
}

function buildWhere(filters: AuditFilters): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {};

  if (filters.from || filters.to) {
    where.at = {
      ...(filters.from ? { gte: startOfDayInParis(filters.from) } : {}),
      // Inclusive of the whole end day: a range of "today to today" that
      // returned nothing after midnight would be read as "nothing happened".
      ...(filters.to ? { lt: endOfDayInParis(filters.to) } : {}),
    };
  }

  if (filters.actorUserId) where.actorUserId = filters.actorUserId;
  if (filters.outcome) where.outcome = filters.outcome;
  if (filters.subjectSid) where.subjectPersonSid = filters.subjectSid.trim();

  // A specific action wins over its group — picking both is not a conflict, it
  // is someone narrowing down.
  if (filters.action) {
    where.action = filters.action;
  } else if (filters.group) {
    where.action = { in: [...ACTION_GROUPS[filters.group]] };
  }

  if (filters.q && filters.q.trim() !== "") {
    where.summary = { contains: filters.q.trim(), mode: "insensitive" };
  }

  return where;
}

export interface AuditPage {
  entries: AuditEntry[];
  total: number;
  page: number;
  pageSize: number;
}

export async function searchAudit(filters: AuditFilters): Promise<AuditPage> {
  await requireCapability("audit.view");

  const where = buildWhere(filters);

  // Count first, then clamp — a page past the end must not report a range that
  // does not exist.
  const total = await db.auditLog.count({ where });
  const lastPage = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(filters.page ?? 1)), lastPage);

  const rows = await db.auditLog.findMany({
    where,
    // By id, not by timestamp: sequence must not depend on clock skew between
    // serverless instances.
    orderBy: { id: "desc" },
    skip: (page - 1) * AUDIT_PAGE_SIZE,
    take: AUDIT_PAGE_SIZE,
  });

  return {
    entries: rows.map(toEntry),
    total,
    page,
    pageSize: AUDIT_PAGE_SIZE,
  };
}

function toEntry(row: {
  id: bigint;
  at: Date;
  actorEmail: string | null;
  actorUserId: string | null;
  action: AuditAction;
  outcome: AuditOutcome;
  entityType: string | null;
  entityId: string | null;
  subjectPersonSid: string | null;
  summary: string;
  data: Prisma.JsonValue | null;
}): AuditEntry {
  return { ...row, id: row.id.toString() };
}

export interface AuditOverview {
  /** The headline: who read a phone number today. */
  phoneRevealsToday: number;
  deniedToday: number;
  totalToday: number;
  total: number;
  byGroup: Array<{ group: ActionGroup; label: string; count: number }>;
  topActors: Array<{ actorUserId: string | null; actorEmail: string | null; count: number }>;
  recentBreaches: AuditEntry[];
}

/**
 * How far back the overview's breakdowns look.
 *
 * Long enough to cover the whole event and the days either side of it, short
 * enough that the aggregates stay bounded as the log grows.
 */
const OVERVIEW_WINDOW_DAYS = 30;

export async function getAuditOverview(): Promise<AuditOverview> {
  await requireCapability("audit.view");

  // "Today" is computed on the SERVER in Europe/Paris, never from the browser.
  const today = todayInParis();
  const dayStart = startOfDayInParis(today);

  /**
   * The two aggregates below are BOUNDED to the recent window.
   *
   * `AuditLog` gains a row on every mutation and is append-only, so it is the
   * one table here that only ever grows. Unbounded `groupBy`s over it were
   * harmless at 39 rows and would not be by the end of a two-week event with
   * two desks running — and the overview is a dashboard somebody leaves open.
   *
   * `total` stays unbounded on purpose: a single `COUNT(*)` is an index-only
   * scan, and "entries in total" is the one figure on the page that would be a
   * lie if it silently meant "entries this fortnight".
   */
  const windowStart = startOfDayInParis(addDays(today, -OVERVIEW_WINDOW_DAYS));

  const [phoneRevealsToday, deniedToday, totalToday, total, byAction, topActors, breaches] =
    await Promise.all([
      db.auditLog.count({ where: { action: "PHONE_REVEALED", at: { gte: dayStart } } }),
      db.auditLog.count({ where: { outcome: "DENIED", at: { gte: dayStart } } }),
      db.auditLog.count({ where: { at: { gte: dayStart } } }),
      db.auditLog.count(),
      db.auditLog.groupBy({
        by: ["action"],
        where: { at: { gte: windowStart } },
        _count: { action: true },
      }),
      db.auditLog.groupBy({
        by: ["actorUserId", "actorEmail"],
        where: { at: { gte: windowStart } },
        _count: { actorUserId: true },
        orderBy: { _count: { actorUserId: "desc" } },
        take: 5,
      }),
      db.auditLog.findMany({
        where: { action: { in: [...ACTION_GROUPS.breaches] } },
        orderBy: { id: "desc" },
        take: 5,
      }),
    ]);

  const counts = new Map(byAction.map((row) => [row.action, row._count.action]));

  const byGroup = (Object.keys(ACTION_GROUPS) as ActionGroup[])
    .map((group) => ({
      group,
      label: ACTION_GROUP_LABELS[group],
      count: ACTION_GROUPS[group].reduce((sum, action) => sum + (counts.get(action) ?? 0), 0),
    }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);

  return {
    phoneRevealsToday,
    deniedToday,
    totalToday,
    total,
    byGroup,
    topActors: topActors.map((row) => ({
      actorUserId: row.actorUserId,
      actorEmail: row.actorEmail,
      count: row._count.actorUserId,
    })),
    recentBreaches: breaches.map(toEntry),
  };
}

/** Distinct actors, for the filter dropdown. */
export async function listAuditActors(): Promise<
  Array<{ id: string; email: string }>
> {
  await requireCapability("audit.view");

  const rows = await db.auditLog.groupBy({
    by: ["actorUserId", "actorEmail"],
    where: { actorUserId: { not: null } },
  });

  return rows
    .filter((row): row is { actorUserId: string; actorEmail: string } =>
      Boolean(row.actorUserId && row.actorEmail),
    )
    .map((row) => ({ id: row.actorUserId, email: row.actorEmail }))
    .sort((a, b) => a.email.localeCompare(b.email));
}
