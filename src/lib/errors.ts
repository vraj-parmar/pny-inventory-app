/**
 * Service errors (docs/spec/15-api-operations.md).
 *
 * Operations return a discriminated result rather than throwing strings — the
 * desk needs actionable errors, not stack traces.
 */

export const ERROR_CODES = [
  /** SID or entity absent, OR out of the caller's gender scope. */
  "NOT_FOUND",
  "FORBIDDEN",
  "INSUFFICIENT_STOCK",
  "EXCEEDS_OUTSTANDING",
  "INVALID_STATE",
  "DUPLICATE_REQUEST",
  "VALIDATION_FAILED",
  "CONFLICT",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export class ServiceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    /** Field-level detail for VALIDATION_FAILED. */
    readonly fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export type ServiceResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: ErrorCode; message: string; fields?: Record<string, string[]> };

export function ok<T>(data: T): ServiceResult<T> {
  return { ok: true, data };
}

export function fail<T>(
  code: ErrorCode,
  message: string,
  fields?: Record<string, string[]>,
): ServiceResult<T> {
  return fields ? { ok: false, code, message, fields } : { ok: false, code, message };
}

/**
 * Out-of-scope must be INDISTINGUISHABLE from not-found.
 *
 * Returning "this person exists but you may not serve them" would leak
 * membership of the other gender's list to a scoped volunteer
 * (docs/spec/12-access-control.md). Always use this helper rather than writing a
 * bespoke message at the call site.
 */
export function notFoundOrOutOfScope(): ServiceError {
  return new ServiceError("NOT_FOUND", "Not found in your area");
}

/** Postgres error codes worth translating into something a volunteer can act on. */
const PG_UNIQUE_VIOLATION = "23505";
const PG_LOCK_TIMEOUT = "55P03";
const PG_SERIALIZATION_FAILURE = "40001";
const PG_DEADLOCK = "40P01";

function pgCodeOf(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { code?: unknown; meta?: { code?: unknown } };
  if (typeof candidate.code === "string") return candidate.code;
  if (typeof candidate.meta?.code === "string") return candidate.meta.code;
  return undefined;
}

/** Turns an unknown thrown value into a ServiceResult. */
export function toResult<T>(error: unknown): ServiceResult<T> {
  if (error instanceof ServiceError) {
    return fail(error.code, error.message, error.fields);
  }

  switch (pgCodeOf(error)) {
    case PG_UNIQUE_VIOLATION:
      return fail(
        "DUPLICATE_REQUEST",
        "This looks like a repeat of something already submitted.",
      );
    case PG_LOCK_TIMEOUT:
    case PG_SERIALIZATION_FAILURE:
    case PG_DEADLOCK:
      return fail(
        "CONFLICT",
        "Someone else was editing this at the same time — please try again.",
      );
    default:
      // Never surface a raw database message to a volunteer at a desk.
      console.error("Unhandled service error:", error);
      return fail("INTERNAL", "Something went wrong. Please try again.");
  }
}
