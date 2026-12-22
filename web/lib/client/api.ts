"use client";
import "./polyfill";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import {
  ed25519Signer,
  signClassicEntry,
  signSmartAccountEntry,
  entryAddress,
  type Call,
  type SignerSpec,
} from "@safeorbit/core";

export interface ApiError {
  status?: number;
  code: number | null;
  name?: string;
  title: string;
  detail: string;
  raw?: string;
}

export class CallFailed extends Error {
  constructor(public readonly info: ApiError) {
    super(info.title);
  }
}

/**
 * Proves a request comes from this device's key (Guardian identity or the
 * Parent's signer) without passwords: Ed25519 over "safeorbit|METHOD|PATH|TS".
 */
export function signedHeaders(secret: string, method: string, path: string): Record<string, string> {
  const kp = Keypair.fromSecret(secret);
  const ts = String(Math.floor(Date.now() / 1000));
  const p = path.split("?")[0];
  const sig = kp.sign(Buffer.from(`safeorbit|${method.toUpperCase()}|${p}|${ts}`));
  return { "x-so-key": kp.publicKey(), "x-so-ts": ts, "x-so-sig": Buffer.from(sig).toString("base64") };
}

export async function api<T>(path: string, body?: unknown, method?: string, signer?: string): Promise<T> {
  const m = method ?? (body === undefined ? "GET" : "POST");
  const headers: Record<string, string> = {
    ...(body === undefined ? {} : { "content-type": "application/json" }),
    ...(signer ? signedHeaders(signer, m, path) : {}),
  };
  const r = await fetch(path, {
    method: m,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || data?.error) {
    throw new CallFailed({ status: r.status, ...(data?.error ?? { code: null, title: "No connection", detail: `The server answered ${r.status}. Please try again.` }) });
  }
  return data as T;
}

export interface PublicConfig {
  networkPassphrase: string;
  contracts: { freeze: string; allowlist: string; timelock: string; guard: string; ed25519Verifier: string; spendingLimit: string; threshold: string };
  usdc: { code: string; issuer: string; sac: string; selfIssued: boolean };
  periodLedgers: number;
  payeeDelayLedgers: number;
  ledgerSeconds: number;
  demoContacts: Array<{ name: string; address: string }>;
  demoScammer: string | null;
  channels: boolean;
}

let cfg: Promise<PublicConfig> | null = null;
export const config = () => (cfg ??= api<PublicConfig>("/api/config"));

export interface Sent {
  hash: string;
  via: "channels" | "fee-payer";
  ms: number;
  fallbackReason?: string;
}

const SIGNATURE_LEDGERS = 60;

/** prepare (server) -> sign (here, on the device) -> check + relay (server). */
export async function sendCall(
  call: Call,
  signing: { account?: string; ruleId?: number; secrets?: string[]; classic?: string[] },
): Promise<Sent> {
  const c = await config();
  const p = await api<{ func: string; auth: string[]; latestLedger: number }>("/api/prepare", {
    contract: call.contract,
    method: call.method,
    args: call.args.map((a) => a.toXDR("base64")),
  });
  const validUntil = p.latestLedger + SIGNATURE_LEDGERS;
  const signed: string[] = [];
  for (const raw of p.auth) {
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(raw, "base64");
    const who = entryAddress(entry);
    if (who && who === signing.account) {
      const signers = (signing.secrets ?? []).map((s) => ed25519Signer(Keypair.fromSecret(s), c.contracts.ed25519Verifier));
      signed.push(
        (
          await signSmartAccountEntry(entry, {
            account: who,
            ruleId: signing.ruleId ?? 1,
            signers,
            validUntilLedger: validUntil,
            networkPassphrase: c.networkPassphrase,
          })
        ).toXDR("base64"),
      );
    } else if (who) {
      const kp = (signing.classic ?? []).map((s) => Keypair.fromSecret(s)).find((k) => k.publicKey() === who);
      if (!kp) throw new Error("Missing signer");
      signed.push((await signClassicEntry(entry, kp, validUntil, c.networkPassphrase)).toXDR("base64"));
    } else {
      signed.push(raw);
    }
  }
  return api<Sent>("/api/submit", { func: p.func, auth: signed });
}

/**
 * Co-sign, step 1 (Parent): prepare an over-limit transfer on Rule 2 and sign
 * it with the Parent's key only. Returns what the Guardian needs.
 */
export async function prepareCosign(call: Call, account: string, parentSecret: string) {
  const c = await config();
  const p = await api<{ func: string; auth: string[]; latestLedger: number }>("/api/prepare", {
    contract: call.contract,
    method: call.method,
    args: call.args.map((a) => a.toXDR("base64")),
  });
  // Valid for ~1 day so the Guardian has time to approve.
  const validUntil = p.latestLedger + Math.round(86_400 / c.ledgerSeconds);
  const entry = xdr.SorobanAuthorizationEntry.fromXDR(p.auth.find((a) => entryAddress(xdr.SorobanAuthorizationEntry.fromXDR(a, "base64")) === account)!, "base64");
  const kp = Keypair.fromSecret(parentSecret);
  let parentSig = "";
  await signSmartAccountEntry(entry, {
    account,
    ruleId: 2,
    signers: [{ spec: ed25519Signer(kp, c.contracts.ed25519Verifier).spec, sign: (d) => { const s = kp.sign(Buffer.from(d)); parentSig = Buffer.from(s).toString("hex"); return s; } }],
    validUntilLedger: validUntil,
    networkPassphrase: c.networkPassphrase,
  });
  return { func: p.func, entry: entry.toXDR("base64"), validUntil, parentSig, parentKey: Buffer.from(kp.rawPublicKey()).toString("hex") };
}

/** Co-sign, step 2 (Guardian): add the Guardian's signature and relay. */
export async function completeCosign(
  cosign: { func: string; entry: string; validUntil: number; parentSig: string; parentKey: string },
  account: string,
  guardianSecret: string,
): Promise<Sent> {
  const c = await config();
  const parentSpec: SignerSpec = { kind: "External", verifier: c.contracts.ed25519Verifier, publicKey: Buffer.from(cosign.parentKey, "hex") };
  const signed = await signSmartAccountEntry(xdr.SorobanAuthorizationEntry.fromXDR(cosign.entry, "base64"), {
    account,
    ruleId: 2,
    signers: [ed25519Signer(Keypair.fromSecret(guardianSecret), c.contracts.ed25519Verifier)],
    existing: [[parentSpec, Buffer.from(cosign.parentSig, "hex")]],
    validUntilLedger: cosign.validUntil,
    networkPassphrase: c.networkPassphrase,
  });
  return api<Sent>("/api/submit", { func: cosign.func, auth: [signed.toXDR("base64")] });
}

export const explorer = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;

/** Parses a SafeOrbit payment code: safeorbit:pay?to=G...&name=Electric%20Utility */
export function parsePayCode(text: string): { address: string; name?: string } | null {
  const t = text.trim();
  try {
    if (t.startsWith("safeorbit:")) {
      const u = new URL(t.replace("safeorbit:", "https://x/"));
      const to = u.searchParams.get("to");
      if (to) return { address: to, name: u.searchParams.get("name") ?? undefined };
    }
  } catch {
    /* not a code */
  }
  return null;
}
