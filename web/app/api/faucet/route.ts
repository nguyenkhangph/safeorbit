import { USDC_UNIT } from "@safeorbit/core";
import { runCall } from "@safeorbit/core/flow";
import { addr, i128 } from "@safeorbit/core/scval";
import { chain, deployments, issuer, relayConfig } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";
const last = new Map<string, number>();

/** In-app test USDC faucet ($100), only for SafeOrbit-issued test USDC. */
export async function POST(req: Request) {
  try {
    const { account } = await req.json();
    if (!(await store.wallet(account))) throw new Error("Unknown wallet");
    const d = deployments();
    const iss = issuer();
    if (!d.usdc.selfIssued || !iss) throw new Error("Faucet is only available for SafeOrbit test USDC");
    if (Date.now() - (last.get(account) ?? 0) < 60_000) throw new Error("Please wait a minute between faucet requests");
    last.set(account, Date.now());
    const r = await runCall(chain(), relayConfig(), { contract: d.usdc.sac, method: "mint", args: [addr(account), i128(100n * USDC_UNIT)] }, { classic: [iss] });
    return json({ hash: r.hash });
  } catch (e) {
    return errorJson(e);
  }
}
