import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { feePayer } from "./env";

/** An error with an HTTP status and a calm, specific title for the UI. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly title: string,
    detail: string,
  ) {
    super(detail);
  }
}

/*
 * Signed requests.
 *
 * Devices already hold an Ed25519 key (the Guardian's identity, the Parent's
 * signer). A request is accepted from that device when it carries:
 *   x-so-key: G... public key
 *   x-so-ts:  unix seconds (within 5 minutes of the server clock)
 *   x-so-sig: base64 Ed25519 signature of "safeorbit|METHOD|PATH|TS"
 * No passwords, no sessions: the same key that signs on-chain proves who you are.
 */
const SKEW_SECONDS = 300;

export const signedMessage = (method: string, path: string, ts: string) => `safeorbit|${method.toUpperCase()}|${path}|${ts}`;

/** Returns the signer's G... address, or null if the request is unsigned or invalid. */
export function requestSigner(req: Request): string | null {
  const key = req.headers.get("x-so-key");
  const ts = req.headers.get("x-so-ts");
  const sig = req.headers.get("x-so-sig");
  if (!key || !ts || !sig || !StrKey.isValidEd25519PublicKey(key)) return null;
  const age = Math.abs(Date.now() / 1000 - Number(ts));
  if (!Number.isFinite(age) || age > SKEW_SECONDS) return null;
  const path = new URL(req.url).pathname;
  try {
    const ok = Keypair.fromPublicKey(key).verify(Buffer.from(signedMessage(req.method, path, ts)), Buffer.from(sig, "base64"));
    return ok ? key : null;
  } catch {
    return null;
  }
}

/** Throws 401 when unsigned, 403 when signed by someone not in `allowed`. */
export function requireSigner(req: Request, allowed: Array<string | undefined>, who = "the Guardian"): string {
  const signer = requestSigner(req);
  if (!signer) throw new HttpError(401, "Please open this on the right phone", `Only ${who} can do this, from their own device.`);
  if (!allowed.includes(signer)) throw new HttpError(403, "This is for someone else", `Only ${who} can do this.`);
  return signer;
}

/** Hex raw public key -> G... address (the Parent's signer is stored as hex). */
export const gFromHex = (hex: string) => StrKey.encodeEd25519PublicKey(Buffer.from(hex, "hex"));

/*
 * Invite tokens: "<id>.<mac>". The invite payload lives on the server under
 * <id>; the MAC (HMAC-SHA256 with INVITE_SIGNING_SECRET) proves the id was
 * issued here. Short links, nothing in the link to tamper with.
 */
function inviteKey(): Buffer {
  const s = process.env.INVITE_SIGNING_SECRET;
  if (s && s.length >= 32) return Buffer.from(s);
  // Local `pnpm demo` fallback: derived from the server-only fee payer secret.
  return createHash("sha256").update(`safeorbit-invite|${feePayer().secret()}`).digest();
}

const mac = (id: string) => createHmac("sha256", inviteKey()).update(`invite|${id}`).digest("base64url").slice(0, 22);

export const signInviteId = (id: string) => `${id}.${mac(id)}`;

export function verifyInviteToken(token: string): string {
  const m = /^([a-f0-9]{16})\.([A-Za-z0-9_-]{22})$/.exec(token ?? "");
  if (!m) throw new HttpError(400, "This link does not work", "This invite link is incomplete. Ask your Guardian to send it again.");
  const want = Buffer.from(mac(m[1]));
  const got = Buffer.from(m[2]);
  if (want.length !== got.length || !timingSafeEqual(want, got)) {
    throw new HttpError(403, "This link does not work", "This invite link was changed or is not from SafeOrbit. Ask your Guardian for a new one.");
  }
  return m[1];
}
