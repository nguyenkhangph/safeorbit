"use client";
import "./polyfill";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import { ed25519Signer, signSmartAccountEntry } from "@safeorbit/core/auth";
import { api, config } from "./api";

/** Signature lifetime in ledgers (~5 minutes), as in api.ts sendCall. */
const SIGNATURE_LEDGERS = 60;

export interface CreatedWallet {
  account: string;
  createTx: string;
  mintTx?: string;
  mode: "single" | "split";
}

export interface Progress {
  done: number;
  total: number;
  label: string;
}

/**
 * Creates the Parent's wallet from an invite. Normally one request. During a
 * Soroban fee spike the server answers `mode: "split"`: this phone then signs
 * each small setup step with the Parent's own key (Rule 0), the server checks
 * and relays it, and "finish" verifies the whole layout on-chain.
 *
 * Retrying with the SAME keys is safe: duress onboarding is idempotent, and a
 * failed split setup releases the invite before the error is shown.
 */
export async function createWalletFromInvite(
  opts: { token: string; parent: Keypair; duress: Keypair; parentName: string },
  onProgress?: (p: Progress) => void,
): Promise<CreatedWallet> {
  const { token, parent, duress, parentName } = opts;
  // The duress key is a freeze-only identity; the server creates it on testnet (sponsored).
  await api("/api/onboard", { kind: "duress", publicKey: duress.publicKey(), token });
  const first = await api<CreatedWallet & { steps?: string[] }>("/api/wallet", {
    token,
    parentKey: Buffer.from(parent.rawPublicKey()).toString("hex"),
    duress: duress.publicKey(),
    parentName,
  });
  if (first.mode !== "split") return first;

  const account = first.account;
  const steps = first.steps ?? [];
  const c = await config();
  const me = ed25519Signer(parent, c.contracts.ed25519Verifier);
  try {
    for (let i = 0; i < steps.length; i++) {
      onProgress?.({ done: i, total: steps.length, label: steps[i] });
      const p = await api<{ auth: string[]; latestLedger: number }>("/api/wallet/setup", { phase: "prepare", token, account, index: i });
      const signed: string[] = [];
      for (const raw of p.auth) {
        const entry = xdr.SorobanAuthorizationEntry.fromXDR(raw, "base64");
        const out = await signSmartAccountEntry(entry, {
          account,
          ruleId: 0,
          signers: [me],
          validUntilLedger: p.latestLedger + SIGNATURE_LEDGERS,
          networkPassphrase: c.networkPassphrase,
        });
        signed.push(out.toXDR("base64"));
      }
      await api("/api/wallet/setup", { phase: "submit", token, account, index: i, auth: signed });
    }
    onProgress?.({ done: steps.length, total: steps.length, label: "Checking your wallet" });
    const done = await api<CreatedWallet>("/api/wallet/setup", { phase: "finish", token, account });
    return { ...done, createTx: first.createTx, mode: "split" };
  } catch (e) {
    // Nothing usable exists yet: make the invite link work again, then show the error.
    await api("/api/wallet/setup", { phase: "abort", token, account }).catch(() => {});
    throw e;
  }
}
