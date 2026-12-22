import { requestSigner, requireSigner } from "@/lib/server/auth";
import { errorJson, json } from "@/lib/server/http";
import { publicApproval, store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/**
 * Anyone with the link sees who and how much. Only the wallet's Guardian
 * (signed request) receives the co-sign payload needed to add a signature.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await store.approval((await ctx.params).id);
  if (!a) return json({ error: { code: null, title: "Request not found", detail: "This approval link is not valid any more." } }, 404);
  const w = await store.wallet(a.wallet);
  const isGuardian = requestSigner(req) === a.guardian;
  return json({ ...(isGuardian ? a : publicApproval(a)), parentName: w?.parentName ?? "your parent" });
}

/** Record the outcome after the Guardian's on-chain transaction (Guardian only). */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const id = (await ctx.params).id;
    const a = await store.approval(id);
    if (!a) return json({ error: { code: null, title: "Request not found", detail: "" } }, 404);
    requireSigner(req, [a.guardian]);
    const { status, txHash } = await req.json();
    if (!["approved", "rejected"].includes(status)) throw new Error("bad status");
    await store.updateApproval(id, { status, txHash: typeof txHash === "string" ? txHash.slice(0, 64) : undefined });
    return json({ ok: true });
  } catch (e) {
    return errorJson(e);
  }
}
