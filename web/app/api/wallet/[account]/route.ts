import { calls, read } from "@safeorbit/core";
import { chain, deployments } from "@/lib/server/env";
import { errorJson, json } from "@/lib/server/http";
import { publicApproval, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Everything the Parent home screen and the Guardian card need. */
export async function GET(_req: Request, ctx: { params: Promise<{ account: string }> }) {
  try {
    const { account } = await ctx.params;
    const d = deployments();
    const c = chain();
    const readAll = () => Promise.all([
      read<bigint>(c, d.usdc.sac, "balance", calls.balance(d.usdc.sac, account).args),
      read<boolean>(c, d.contracts.freeze, "is_frozen", calls.isFrozen(d.contracts.freeze, account).args),
      read<string[]>(c, d.contracts.allowlist, "list_payees", calls.listPayees(d.contracts.allowlist, account).args),
      read<Array<{ payee: string; unlock_ledger: number }>>(c, d.contracts.timelock, "pending", calls.pending(d.contracts.timelock, account).args),
      c.server.getLatestLedger(),
    ] as const);
    // Public RPC reads occasionally time out: retry once before failing.
    const [balance, frozen, payees, pending, latest] = await readAll().catch(() => new Promise((r) => setTimeout(r, 600)).then(readAll));
    const rec = await store.wallet(account);
    const approvals = await store.approvalsFor(account);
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
        name: rec?.names[p],
        status: pendingSet.has(p) ? "waiting" : "trusted",
        unlockLedger: pending.find((x) => x.payee === p)?.unlock_ledger,
      })),
      approvals: approvals.filter((a) => a.status === "pending").map(publicApproval),
      // Guardian co-signed payments that went through, so the Parent's phone can show the receipt.
      completed: approvals
        .filter((a) => a.kind === "cosign" && a.status === "approved" && a.txHash)
        .map((a) => ({ id: a.id, payeeName: a.payeeName, amount: a.amount, txHash: a.txHash, at: a.createdAt })),
    });
  } catch (e) {
    return errorJson(e);
  }
}
