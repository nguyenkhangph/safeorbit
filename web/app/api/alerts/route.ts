import { rpc } from "@stellar/stellar-sdk";
import { chain } from "@/lib/server/env";
import { HttpError, requireSigner } from "@/lib/server/auth";
import { errorJson, json, newId } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const guardian = new URL(req.url).searchParams.get("guardian");
  return json(guardian ? await store.alertsOf(guardian) : []);
}

/**
 * Coercion alert from the Parent's device after a Duress PIN freeze. The
 * freeze tx must exist on-chain before the alert is accepted.
 */
export async function POST(req: Request) {
  try {
    const b = await req.json();
    const w = await store.wallet(b.wallet);
    if (!w) throw new Error("Unknown wallet");
    const tx = await chain().server.getTransaction(b.freezeTx);
    if (tx.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw new Error("freeze tx not confirmed");
    await store.addAlert({
      id: newId(),
      wallet: w.account,
      guardian: w.guardian,
      attemptedPayee: String(b.attemptedPayee ?? ""),
      attemptedPayeeName: b.attemptedPayeeName,
      amount: b.amount,
      freezeTx: b.freezeTx,
      createdAt: new Date().toISOString(),
    });
    return json({ ok: true });
  } catch (e) {
    return errorJson(e);
  }
}

/** Guardian only: resolve one alert ({id}) or every alert of a wallet ({wallet}, sent on unlock). */
export async function PATCH(req: Request) {
  try {
    const { id, wallet } = await req.json();
    if (wallet) {
      const w = await store.wallet(wallet);
      if (!w) throw new HttpError(404, "Wallet not found", "");
      requireSigner(req, [w.guardian]);
      await store.ackAlertsFor(wallet);
      return json({ ok: true });
    }
    const a = await store.alert(id);
    if (!a) throw new HttpError(404, "Alert not found", "");
    requireSigner(req, [a.guardian]);
    await store.ackAlert(id);
    return json({ ok: true });
  } catch (e) {
    return errorJson(e);
  }
}
