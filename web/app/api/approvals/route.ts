import { errorJson, json, newId } from "@/lib/server/http";
import { store, type Approval } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const guardian = u.searchParams.get("guardian");
  const wallet = u.searchParams.get("wallet");
  if (guardian) return json(await store.approvalsOf(guardian));
  if (wallet) return json(await store.approvalsFor(wallet));
  return json([]);
}

/** The Parent's app asks the Guardian for a 1-tap approval. */
export async function POST(req: Request) {
  try {
    const b = await req.json();
    const w = await store.wallet(b.wallet);
    if (!w) throw new Error("Unknown wallet");
    if (b.kind !== "fast_track" && b.kind !== "cosign") throw new Error("bad kind");
    const a: Approval = {
      id: newId(),
      wallet: w.account,
      guardian: w.guardian,
      kind: b.kind,
      payee: b.payee,
      payeeName: String(b.payeeName ?? "Contact").slice(0, 60),
      amount: b.amount,
      cosign: b.cosign,
      createdAt: new Date().toISOString(),
      status: "pending",
    };
    if (b.payeeName) await store.setName(w.account, b.payee, a.payeeName);
    await store.addApproval(a);
    return json(a);
  } catch (e) {
    return errorJson(e);
  }
}
