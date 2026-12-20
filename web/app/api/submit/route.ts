import { Address, xdr } from "@stellar/stellar-sdk";
import { check } from "@safeorbit/core";
import { submitInvoke } from "@safeorbit/core/relay";
import { allowedContracts, chain, relayConfig } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";

export const dynamic = "force-dynamic";

/**
 * Step 2: re-simulate with the signed entries (enforcing mode: every policy
 * runs on the live ledger), then relay via OZ Channels with the fee-payer
 * fallback. A policy rejection comes back as a plain-English error with its
 * contract code; nothing is submitted.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { func: string; auth: string[]; checkOnly?: boolean };
    const func = xdr.HostFunction.fromXDR(body.func, "base64");
    if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("Only contract calls can be relayed");
    const target = Address.fromScAddress(func.invokeContract.contractAddress).toString();
    if (!allowedContracts().has(target)) throw new Error("Contract not allowed");
    const auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
    await check(chain(), func, auth);
    if (body.checkOnly) return json({ ok: true });
    const r = await submitInvoke(relayConfig(), func, auth);
    return json({ hash: r.hash, via: r.via, ms: r.ms, ledger: r.ledger, fallbackReason: r.fallbackReason });
  } catch (e) {
    return errorJson(e);
  }
}
