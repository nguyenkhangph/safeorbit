/**
 * prepare -> sign -> check -> relay, for Node (scripts, web API routes).
 * Server-only: imports the Channels client.
 */
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { entryAddress, signClassicEntry, signSmartAccountEntry, type AccountSigner } from "./auth.js";
import { SafeOrbitError } from "./errors.js";
import { submitInvoke, type RelayConfig } from "./relay.js";
import { check, prepare, type Chain } from "./rpc.js";
import type { Call } from "./wallet.js";

export interface Signing {
  smartAccount?: { account: string; ruleId: number; signers: AccountSigner[] };
  classic?: Keypair[];
}

export interface CallResult {
  hash: string;
  via: "channels" | "fee-payer";
  ms: number;
  ledger?: number;
  feeStroops?: string;
  fallbackReason?: string;
}

/** Signature lifetime: ~5 minutes of ledgers. */
export const SIGNATURE_LEDGERS = 60;

export async function signAll(
  chain: Chain,
  auth: xdr.SorobanAuthorizationEntry[],
  signing: Signing,
  validUntil: number,
): Promise<xdr.SorobanAuthorizationEntry[]> {
  const out: xdr.SorobanAuthorizationEntry[] = [];
  for (const entry of auth) {
    const who = entryAddress(entry);
    if (who === null) {
      out.push(entry);
    } else if (signing.smartAccount && who === signing.smartAccount.account) {
      out.push(
        await signSmartAccountEntry(entry, {
          ...signing.smartAccount,
          validUntilLedger: validUntil,
          networkPassphrase: chain.networkPassphrase,
        }),
      );
    } else {
      const kp = signing.classic?.find((k) => k.publicKey() === who);
      if (!kp) throw new Error(`No signer available for ${who}`);
      out.push(await signClassicEntry(entry, kp, validUntil, chain.networkPassphrase));
    }
  }
  return out;
}

/**
 * Runs one contract call end to end. Policy rejections surface as
 * SafeOrbitError with the exact contract code from enforcing simulation,
 * before anything is submitted.
 */
export async function runCall(
  chain: Chain,
  relayCfg: RelayConfig,
  call: Call,
  signing: Signing,
): Promise<CallResult> {
  const t0 = Date.now();
  const prepared = await prepare(chain, call.contract, call.method, call.args);
  const validUntil = prepared.latestLedger + SIGNATURE_LEDGERS;
  const signed = await signAll(chain, prepared.auth, signing, validUntil);
  await check(chain, prepared.func, signed);
  const res = await submitInvoke(relayCfg, prepared.func, signed);
  return { ...res, ms: Date.now() - t0 };
}

/** Expects a call to be rejected on-chain with `code`. Returns the error. */
export async function expectRejected(
  chain: Chain,
  call: Call,
  signing: Signing,
  code: number,
): Promise<SafeOrbitError> {
  let prepared;
  try {
    prepared = await prepare(chain, call.contract, call.method, call.args);
  } catch (e) {
    if (e instanceof SafeOrbitError && e.code === code) return e;
    throw e;
  }
  const signed = await signAll(chain, prepared.auth, signing, prepared.latestLedger + SIGNATURE_LEDGERS);
  try {
    await check(chain, prepared.func, signed);
  } catch (e) {
    if (e instanceof SafeOrbitError && e.code === code) return e;
    throw e;
  }
  throw new Error(`Expected rejection ${code} but the call would succeed`);
}
