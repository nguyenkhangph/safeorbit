import "server-only";
import { HttpError, verifyInviteToken } from "./auth";
import { store, type InviteRecord } from "./store";

/**
 * Loads a live invite from its token: 403 if the token was not issued here,
 * 404 if unknown, 410 if expired, 409 if already used.
 */
/** An unfinished split setup is abandoned after this long; the link works again. */
const STALE_SETUP_MS = 15 * 60 * 1000;

export async function liveInvite(token: string): Promise<InviteRecord> {
  const id = verifyInviteToken(token);
  let inv = await store.invite(id);
  if (!inv) throw new HttpError(404, "This link does not work", "We could not find this invite. Ask your Guardian for a new one.");
  if (inv.pending && !inv.finalizedAt && Date.now() - Date.parse(inv.pending.startedAt) > STALE_SETUP_MS) {
    await store.releaseInvite(id); // the half-built wallet holds no money; start over
    inv = (await store.invite(id))!;
  }
  if (inv.usedAt) throw new HttpError(409, "Invite link already used", `This invite link has already been used. Ask ${inv.guardianName} to send a new one.`);
  if (inv.expiresAt < Date.now() / 1000) throw new HttpError(410, "Invite link expired", `This invite link has expired. Ask ${inv.guardianName} to send a new one.`);
  return inv;
}

/** What the Parent's phone may see before creating the wallet. */
export const publicInvite = (i: InviteRecord) => ({
  guardianName: i.guardianName,
  guardianPhone: i.guardianPhone,
  guardian: i.guardian,
  dailyLimitUsd: i.dailyLimitUsd,
  contacts: i.contacts.map((c) => ({ name: c.name })),
  expiresAt: i.expiresAt,
});

/** The invite behind a split setup that is still in progress (403/409 otherwise). */
export async function pendingInvite(token: string, account: string): Promise<InviteRecord & { pending: NonNullable<InviteRecord["pending"]> }> {
  const id = verifyInviteToken(token);
  const inv = await store.invite(id);
  if (!inv?.pending || inv.pending.account !== account || inv.finalizedAt) {
    throw new HttpError(409, "This setup is not in progress", "Open your invite link again to start over.");
  }
  return inv as InviteRecord & { pending: NonNullable<InviteRecord["pending"]> };
}
