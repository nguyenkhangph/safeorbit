import { USDC_UNIT } from "./config.js";

/** 200000000n -> "$20.00" (USDC is shown as US dollars, 1:1). */
export function usd(units: bigint | number | string): string {
  const v = BigInt(units);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const cents = (abs * 100n + USDC_UNIT / 2n) / USDC_UNIT;
  const dollars = cents / 100n;
  const rest = (cents % 100n).toString().padStart(2, "0");
  const withCommas = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}$${withCommas}.${rest}`;
}

/** "20", "20.5", "$1,250.00" -> base units. Throws on bad input. */
export function parseUsd(input: string): bigint {
  const clean = input.replace(/[$,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) throw new Error("Enter an amount like 20 or 20.50");
  const [whole, frac = ""] = clean.split(".");
  return BigInt(whole) * USDC_UNIT + (BigInt(frac.padEnd(2, "0")) * USDC_UNIT) / 100n;
}

/** Short, human address for the rare places one must be shown. */
export function shortAddress(a: string): string {
  return a.length > 12 ? `${a.slice(0, 4)}...${a.slice(-4)}` : a;
}

/** "Sent $20.00 to Electric Utility at 7:05 PM" */
export function receiptLine(kind: "sent" | "received", amount: bigint, name: string, at: Date): string {
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return kind === "sent" ? `Sent ${usd(amount)} to ${name} at ${time}` : `Received ${usd(amount)} from ${name} at ${time}`;
}
