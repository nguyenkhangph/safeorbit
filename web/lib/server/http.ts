import "server-only";
import { NextResponse } from "next/server";
import { ERROR_NAME, SafeOrbitError } from "@safeorbit/core";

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
          title: e.friendly?.title ?? "Something went wrong",
          detail: e.friendly?.detail ?? e.message,
          raw: e.raw.slice(0, 2000),
        },
      },
      status,
    );
  }
  const msg = e instanceof Error ? e.message : String(e);
  console.error(e);
  return json({ error: { code: null, title: "Something went wrong", detail: msg } }, status === 400 ? 500 : status);
}

export const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
