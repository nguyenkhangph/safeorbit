import { calls, read } from "@safeorbit/core";
import { chain, deployments } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Everything the Parent home screen and the Guardian card need. */
export async function GET(_req: Request, ctx: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await ctx.params;
    const d = deployments();
    const c = chain();
    const [balance, frozen, payees, pending, latest] = await Promise.all([
      read<bigint>(c, d.usdc.sac, "balance", calls.balance(d.usdc.sac, account).args),
      read<boolean>(c, d.contracts.freeze, "is_frozen", calls.isFrozen(d.contracts.freeze, account).args),
      read<string[]>(c, d.contracts.allowlist, "list_payees", calls.listPayees(d.contracts.allowlist, account).args),
      read<Array<{ payee: string; unlock_ledger: number }>>(c, d.contracts.timelock, "pending", calls.pending(d.contracts.timelock, account).args),
      c.server.getLatestLedger(),
    ]);
    const rec = await store.wallet(account);
    const pendingSet = new Set(pending.map((p) => p.payee));
    return json({
      account,
      balance,
      frozen,
      ledger: latest.sequence,
      guardianName: rec?.guardianName ?? "your Guardian",
      guardianPhone: rec?.guardianPhone,
      parentName: rec?.parentName,
      contacts: payees.map((p) => ({
        address: p,
        name: rec?.names[p] ?? "Contact",
        status: pendingSet.has(p) ? "waiting" : "trusted",
        unlockLedger: pending.find((x) => x.payee === p)?.unlock_ledger,
      })),
      approvals: (await store.approvalsFor(account)).filter((a) => a.status === "pending"),
    });
  } catch (e) {
    return errorJson(e);
  }
}
