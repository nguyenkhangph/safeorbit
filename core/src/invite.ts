/**
 * Zero-Setup Invite tokens.
 *
 * The link carries ONLY public setup parameters chosen by the Guardian: no
 * secret keys, no seed phrases. It expires, and the server marks its `id` as
 * used once a wallet is created from it (one-time).
 */
export interface InviteContact {
  name: string;
  address: string;
}

export interface Invite {
  v: 1;
  id: string;
  guardianName: string;
  guardianPhone?: string;
  /** Guardian identity for policy admin (G...). */
  guardian: string;
  /** Guardian co-signing public key, hex (External Ed25519 signer). */
  guardianKey: string;
  dailyLimitUsd: number;
  contacts: InviteContact[];
  /** Unix seconds. */
  expiresAt: number;
}

// Portable base64url (browser + Node, no Buffer).
const b64url = {
  enc(s: string): string {
    const bytes = new TextEncoder().encode(s);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  },
  dec(s: string): string {
    const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
    const bin = atob(pad);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  },
};

export function encodeInvite(inv: Invite): string {
  return b64url.enc(JSON.stringify(inv));
}

export function decodeInvite(token: string, now = Date.now() / 1000): Invite {
  let inv: Invite;
  try {
    inv = JSON.parse(b64url.dec(token));
  } catch {
    throw new Error("This invite link is not valid.");
  }
  if (inv.v !== 1 || !inv.id || !inv.guardian || !inv.guardianKey) throw new Error("This invite link is not valid.");
  if (inv.expiresAt < now) throw new Error("This invite link has expired. Ask your Guardian for a new one.");
  if (!Number.isFinite(inv.dailyLimitUsd) || inv.dailyLimitUsd <= 0) throw new Error("This invite link is not valid.");
  return inv;
}
