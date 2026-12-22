import { errorJson, json } from "@/lib/server/http";
import { liveInvite, publicInvite } from "@/lib/server/invites";

export const dynamic = "force-dynamic";

/** Checked when the invite page opens: 200 if usable, else 403/404/409/410. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  try {
    return json(publicInvite(await liveInvite((await ctx.params).token)));
  } catch (e) {
    return errorJson(e);
  }
}
