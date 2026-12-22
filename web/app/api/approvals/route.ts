import { gFromHex, HttpError, requireSigner } from "@/lib/server/auth";
import { errorJson, json, newId } from "@/lib/server/http";
import { publicApproval, store, type Approval } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Lists never include the co-sign payload. */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const guardian = u.searchParams.get("guardian");
  const wallet = u.searchParams.get("wallet");
  const list = guardian ? await store.approvalsOf(guardian) : wallet ? await store.approvalsFor(wallet) : [];
  return json(list.map(publicApproval));
}

/** The Parent's phone asks the Guardian for a 1-tap approval (signed by the Parent's key). */
export async function POST(req: Request) {
  try {
    const b = await req.json();
    const w = await store.wallet(b.wallet);
    if (!w) throw new HttpError(404, "Wallet not found", "This wallet is not known here.");
    if (w.parentKey) requireSigner(req, [gFromHex(w.parentKey)], "the Parent's phone");
    if (b.kind !== "fast_track" && b.kind !== "cosign") throw new HttpError(400, "Could not ask", "Unknown request type.");
    const a: Approval = {
      id: newId(),
      wallet: w.account,
      guardian: w.guardian,
      kind: b.kind,
      payee: b.payee,
      payeeName: String(b.payeeName ?? "New contact").slice(0, 60),
      amount: b.amount,
      cosign: b.kind === "cosign" ? b.cosign : undefined,
      createdAt: new Date().toISOString(),
      status: "pending",
    };
    if (b.payeeName) await store.setName(w.account, b.payee, a.payeeName);
    await store.addApproval(a);
    return json(publicApproval(a));
  } catch (e) {
    return errorJson(e);
  }
}
