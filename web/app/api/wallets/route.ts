import { json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

/** Wallets a Guardian looks after (public addresses only). */
export async function GET(req: Request) {
  const guardian = new URL(req.url).searchParams.get("guardian");
  return json(guardian ? (await store.walletsOf(guardian)).map((w) => w.account) : []);
}
