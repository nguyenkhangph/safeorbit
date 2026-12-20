import { xdr } from "@stellar/stellar-sdk";
import { prepare } from "@safeorbit/core";
import { allowedContracts, chain } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * Step 1 of a gasless call: simulate and return the host function plus the
 * unsigned authorization entries. The browser signs them locally; keys never
 * leave the device.
 */
export async function POST(req: Request) {
  try {
    const { contract, method, args } = (await req.json()) as { contract: string; method: string; args: string[] };
    if (!allowedContracts().has(contract)) throw new Error("Contract not allowed");
    const p = await prepare(chain(), contract, method, args.map((a) => xdr.ScVal.fromXDR(a, "base64")));
    return json({
      func: p.func.toXDR("base64"),
      auth: p.auth.map((a) => a.toXDR("base64")),
      latestLedger: p.latestLedger,
    });
  } catch (e) {
    return errorJson(e);
  }
}
