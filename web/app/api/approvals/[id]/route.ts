import { errorJson, json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const a = await store.approval((await ctx.params).id);
  if (!a) return json({ error: { title: "Not found" } }, 404);
  const w = await store.wallet(a.wallet);
  return json({ ...a, parentName: w?.parentName ?? "your parent" });
}

/** Record the outcome after the Guardian's on-chain transaction. The status
 * is informational; the chain is the source of truth. */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { status, txHash } = await req.json();
    if (!["approved", "rejected"].includes(status)) throw new Error("bad status");
    await store.updateApproval((await ctx.params).id, { status, txHash });
    return json({ ok: true });
  } catch (e) {
    return errorJson(e);
  }
}
