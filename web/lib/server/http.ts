import "server-only";
import { NextResponse } from "next/server";
import { ERROR_NAME, SafeOrbitError } from "@safeorbit/core";
import { HttpError } from "./auth";

/** JSON with bigint support. */
export function json(data: unknown, status = 200) {
  return new NextResponse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function errorJson(e: unknown, status = 400) {
  if (e instanceof SafeOrbitError) {
    return json(
      {
        error: {
          code: e.code,
          name: e.code !== null ? ERROR_NAME[e.code] : undefined,
          title: e.friendly?.title ?? "Payment paused for your safety",
          detail: e.friendly?.detail ?? e.message,
          raw: e.raw.slice(0, 2000),
        },
      },
      status,
    );
  }
  if (e instanceof HttpError) return json({ error: { code: null, title: e.title, detail: e.message } }, e.status);
  console.error(e);
  return json({ error: { code: null, title: "We could not finish that", detail: describe(e) } }, status === 400 ? 500 : status);
}

export const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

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
