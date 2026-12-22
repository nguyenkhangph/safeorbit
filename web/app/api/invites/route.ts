import { randomBytes } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { gFromHex, HttpError, requireSigner, signInviteId } from "@/lib/server/auth";
import { errorJson, json } from "@/lib/server/http";
import { store } from "@/lib/server/store";

export const dynamic = "force-dynamic";

const TTL_SECONDS = 48 * 3600;

/**
 * The Guardian creates a one-time invite. The payload is stored here and the
 * link only carries "<id>.<HMAC>", so nobody can edit the daily limit, the
 * contacts or the Guardian on the way to the Parent's phone.
 * The request must be signed with the Guardian's own key.
 */
export async function POST(req: Request) {
  try {
    const b = await req.json();
    const guardian = String(b.guardian ?? "");
    if (!StrKey.isValidEd25519PublicKey(guardian)) throw new HttpError(400, "Could not create the link", "Missing Guardian identity.");
    requireSigner(req, [guardian]);
    const guardianKey = String(b.guardianKey ?? "");
    if (!/^[0-9a-f]{64}$/.test(guardianKey) || gFromHex(guardianKey) !== guardian) {
      throw new HttpError(400, "Could not create the link", "The co-signing key must be the Guardian's own key.");
    }
    const limit = Number(b.dailyLimitUsd);
    if (!Number.isFinite(limit) || limit < 1 || limit > 10_000) throw new HttpError(400, "Check the daily limit", "Choose a daily limit between $1 and $10,000.");
    const contacts = (Array.isArray(b.contacts) ? b.contacts : [])
      .slice(0, 12)
      .map((c: { name?: unknown; address?: unknown }) => ({ name: String(c.name ?? "").trim().slice(0, 40), address: String(c.address ?? "").trim() }))
      .filter((c: { name: string; address: string }) => c.name && (StrKey.isValidEd25519PublicKey(c.address) || StrKey.isValidContract(c.address)));
    const id = randomBytes(8).toString("hex");
    const now = Math.floor(Date.now() / 1000);
    await store.addInvite({
      id,
      guardian,
      guardianKey,
      guardianName: String(b.guardianName ?? "Your Guardian").slice(0, 40),
      guardianPhone: b.guardianPhone ? String(b.guardianPhone).slice(0, 30) : undefined,
      dailyLimitUsd: Math.round(limit * 100) / 100,
      contacts,
      createdAt: new Date().toISOString(),
      expiresAt: now + TTL_SECONDS,
    });
    return json({ token: signInviteId(id), expiresAt: now + TTL_SECONDS, contacts: contacts.length });
  } catch (e) {
    return errorJson(e);
  }
}
