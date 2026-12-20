/**
 * Shared script environment: .env loading, local key store, chain + relay
 * config, deployments.json. Secrets live ONLY in .env / .safeorbit/ (both
 * git-ignored) and never in DEPLOYMENTS.md.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { CHANNELS_URL, makeServer, TESTNET, type Chain, type Deployments } from "@safeorbit/core";
import type { RelayConfig } from "@safeorbit/core/relay";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const STATE_DIR = join(ROOT, ".safeorbit");
export const KEYS_FILE = join(STATE_DIR, "keys.json");
export const DEPLOYMENTS_JSON = join(ROOT, "deployments.json");
export const DEPLOYMENTS_MD = join(ROOT, "DEPLOYMENTS.md");

export function loadDotEnv() {
  for (const f of [join(ROOT, ".env"), join(ROOT, ".env.local")]) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}
loadDotEnv();

export interface KeyStore {
  feePayer?: string;
  issuer?: string;
  demo?: {
    parent: string;
    guardian: string;
    duress: string;
    contacts: Record<string, string>;
    scammer: string;
    plumber?: string;
  };
}

export function readKeys(): KeyStore {
  return existsSync(KEYS_FILE) ? JSON.parse(readFileSync(KEYS_FILE, "utf8")) : {};
}

export function writeKeys(k: KeyStore) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(KEYS_FILE, JSON.stringify(k, null, 2), { mode: 0o600 });
}

export function readDeployments(): Deployments | null {
  return existsSync(DEPLOYMENTS_JSON) ? JSON.parse(readFileSync(DEPLOYMENTS_JSON, "utf8")) : null;
}

export function writeDeployments(d: Deployments) {
  writeFileSync(DEPLOYMENTS_JSON, JSON.stringify(d, null, 2) + "\n");
}

export const log = (...a: unknown[]) => console.log(...a);
export const ok = (msg: string) => console.log(`  \u001b[32mPASS\u001b[0m ${msg}`);
export const bad = (msg: string) => console.log(`  \u001b[31mFAIL\u001b[0m ${msg}`);
export const step = (msg: string) => console.log(`\n\u001b[1m> ${msg}\u001b[0m`);

export async function friendbot(address: string) {
  const r = await fetch(`${TESTNET.friendbotUrl}?addr=${encodeURIComponent(address)}`);
  if (!r.ok && r.status !== 400) throw new Error(`friendbot ${r.status}: ${await r.text()}`);
}

/** The funded testnet fee payer (fallback relayer). Created + funded once. */
export async function feePayer(): Promise<Keypair> {
  if (process.env.FEE_PAYER_SECRET) return Keypair.fromSecret(process.env.FEE_PAYER_SECRET);
  const keys = readKeys();
  if (keys.feePayer) return Keypair.fromSecret(keys.feePayer);
  const kp = Keypair.random();
  log(`  creating fee payer ${kp.publicKey()} via friendbot`);
  await friendbot(kp.publicKey());
  writeKeys({ ...keys, feePayer: kp.secret() });
  return kp;
}

export async function chainAndRelay(opts: { forceFeePayer?: boolean } = {}) {
  const fp = await feePayer();
  const chain: Chain = {
    server: makeServer(TESTNET.rpcUrl),
    networkPassphrase: TESTNET.networkPassphrase,
    simSource: fp.publicKey(),
  };
  const apiKey = process.env.CHANNELS_API_KEY;
  const relay: RelayConfig = {
    chain,
    feePayer: fp,
    channels: apiKey ? { baseUrl: CHANNELS_URL, apiKey } : undefined,
    forceFeePayer: opts.forceFeePayer || process.env.SAFEORBIT_FORCE_FEE_PAYER === "1",
    log: (m) => log(`  [relay] ${m}`),
  };
  return { chain, relay, feePayer: fp };
}

export function requireDeployments(): Deployments {
  const d = readDeployments();
  if (!d) throw new Error("deployments.json not found. Run `pnpm deploy` first (or `pnpm demo`).");
  return d;
}

export function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
