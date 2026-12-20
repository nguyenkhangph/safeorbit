import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { CHANNELS_URL, makeServer, TESTNET, type Chain, type Deployments } from "@safeorbit/core";
import type { RelayConfig } from "@safeorbit/core/relay";

/** Repo root (web/ is one level down). */
export const ROOT = resolve(process.cwd(), process.cwd().endsWith("web") ? ".." : ".");

function loadDotEnv() {
  for (const f of [join(ROOT, ".env"), join(ROOT, ".env.local")]) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}
loadDotEnv();

interface KeyStore {
  feePayer?: string;
  issuer?: string;
}

function keys(): KeyStore {
  const f = join(ROOT, ".safeorbit/keys.json");
  return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : {};
}

export function deployments(): Deployments {
  if (process.env.SAFEORBIT_DEPLOYMENTS_JSON) return JSON.parse(process.env.SAFEORBIT_DEPLOYMENTS_JSON);
  const f = join(ROOT, "deployments.json");
  if (!existsSync(f)) throw new Error("deployments.json not found: run `pnpm demo` (or `pnpm deploy`) first.");
  return JSON.parse(readFileSync(f, "utf8"));
}

export function feePayer(): Keypair {
  const s = process.env.FEE_PAYER_SECRET ?? keys().feePayer;
  if (!s) throw new Error("No fee payer configured (FEE_PAYER_SECRET).");
  return Keypair.fromSecret(s);
}

export function issuer(): Keypair | null {
  const s = process.env.USDC_ISSUER_SECRET ?? keys().issuer;
  return s ? Keypair.fromSecret(s) : null;
}

export function chain(): Chain {
  return {
    server: makeServer(TESTNET.rpcUrl),
    networkPassphrase: TESTNET.networkPassphrase,
    simSource: feePayer().publicKey(),
  };
}

export function relayConfig(): RelayConfig {
  const apiKey = process.env.CHANNELS_API_KEY;
  return {
    chain: chain(),
    feePayer: feePayer(),
    channels: apiKey ? { baseUrl: CHANNELS_URL, apiKey } : undefined,
    forceFeePayer: process.env.SAFEORBIT_FORCE_FEE_PAYER === "1",
    log: (m) => console.log(`[relay] ${m}`),
  };
}

/** Contracts a browser may ask the relayer to pay for. */
export function allowedContracts(): Set<string> {
  const d = deployments();
  return new Set([d.usdc.sac, d.contracts.allowlist, d.contracts.freeze, d.contracts.timelock]);
}
