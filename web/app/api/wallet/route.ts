import { json } from "@/lib/server/http";
import { createWallet } from "@/lib/server/walletCreate";
import { walletDeps } from "@/lib/server/walletDeps";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Zero-Setup Invite: creates the Parent's wallet from the Guardian's
 * server-stored invite + the Parent's new public key (see walletCreate.ts).
 * 200 = ready (one transaction). 202 = split setup during a fee spike; the
 * phone finishes it via /api/wallet/setup. 503 = network busy, link still valid.
 */
export async function POST(req: Request) {
  const r = await createWallet(await req.json().catch(() => ({})), walletDeps());
  return json(r.body, r.status);
}
