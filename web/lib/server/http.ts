import "server-only";
import { NextResponse } from "next/server";
import { describe, errorBody } from "./errorBody";

/** JSON with bigint support. */
export function json(data: unknown, status = 200) {
  return new NextResponse(JSON.stringify(data, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function errorJson(e: unknown, status = 400) {
  const r = errorBody(e, status);
  if (r.status >= 500) console.error(e);
  return json(r.body, r.status);
}

export const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

export { describe };
