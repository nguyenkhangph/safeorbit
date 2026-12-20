import { StrKey } from "@stellar/stellar-sdk";
import { calls, read, safetyLight } from "@safeorbit/core";
import { chain, deployments } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Green / amber / red safety light for a scanned address, read on-chain. */
export async function GET(req: Request) {
  try {
    const u = new URL(req.url);
    const wallet = u.searchParams.get("wallet")!;
    const address = u.searchParams.get("address")!;
    if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
      return json({ light: "red", reason: "invalid", name: null });
    }
    const d = deployments();
    const c = chain();
    const [entry, latest] = await Promise.all([
      read<{ unlock_ledger: number } | null>(c, d.contracts.allowlist, "get_payee", calls.getPayee(d.contracts.allowlist, wallet, address).args),
      c.server.getLatestLedger(),
    ]);
    return json({ ...safetyLight(entry, latest.sequence), name: (await store.wallet(wallet))?.names[address] ?? null, ledger: latest.sequence });
  } catch (e) {
    return errorJson(e);
  }
}
