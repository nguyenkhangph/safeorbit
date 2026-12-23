/**
 * Maps any thrown value to an HTTP status and a plain-English body.
 * No Next.js or server-only imports, so it is unit-testable.
 */
import { ERROR_NAME, isFeeOverflow, NETWORK_BUSY, SafeOrbitError } from "@safeorbit/core";

/** An error with an HTTP status and a calm, specific title for the UI. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly title: string,
    detail: string,
  ) {
    super(detail);
  }
}

/** Plain text for any thrown value (never "[object Object]"). */
export function describe(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    const s = JSON.stringify(e, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    return s && s !== "{}" ? s.slice(0, 500) : String(e);
  } catch {
    return String(e);
  }
}

export interface ErrorBody {
  status: number;
  body: { error: { code: number | null; title: string; detail: string; name?: string; raw?: string; retryable?: boolean } };
}

export function errorBody(e: unknown, status = 400): ErrorBody {
  // Fee spikes and a busy network are temporary: 503 with plain words, never raw SDK text.
  if (isFeeOverflow(e) || (e instanceof Error && e.name === "NetworkCongestedError")) {
    return { status: 503, body: { error: { code: null, retryable: true, ...NETWORK_BUSY } } };
  }
  if (e instanceof SafeOrbitError) {
    return {
      status,
      body: {
        error: {
          code: e.code,
          name: e.code !== null ? ERROR_NAME[e.code] : undefined,
          title: e.friendly?.title ?? "Payment paused for your safety",
          detail: e.friendly?.detail ?? e.message,
          raw: e.raw.slice(0, 2000),
        },
      },
    };
  }
  if (e instanceof HttpError) return { status: e.status, body: { error: { code: null, title: e.title, detail: e.message } } };
  return { status: status === 400 ? 500 : status, body: { error: { code: null, title: "We could not finish that", detail: describe(e) } } };
}
