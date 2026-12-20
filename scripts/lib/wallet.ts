/**
 * Creates a SafeOrbit wallet for the seeded demo cast in ONE transaction and
 * funds it with test USDC. Used by setup-wallet.ts and e2e.ts.
 */
import { randomBytes } from "node:crypto";
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { contractIdFor, deployWalletOp, TESTNET, USDC_UNIT, type Deployments, type TxRecord, type WalletSpec } from "@safeorbit/core";
import { runCall } from "@safeorbit/core/flow";
import { submitFromFeePayer, type RelayConfig } from "@safeorbit/core/relay";
import { addr, i128 } from "@safeorbit/core/scval";
import type { Chain } from "@safeorbit/core";
import { readKeys } from "./env.js";

export const DAILY_LIMIT_USD = 80n;
export const STARTING_BALANCE_USD = 450n;

export async function createDemoWallet(d: Deployments, chain: Chain, relay: RelayConfig, feePayer: Keypair) {
  const keys = readKeys();
  if (!keys.demo) throw new Error("Run `pnpm seed` first.");
  const parent = Keypair.fromSecret(keys.demo.parent);
  const guardian = Keypair.fromSecret(keys.demo.guardian);
  const duress = Keypair.fromSecret(keys.demo.duress);
  const contacts = Object.entries(keys.demo.contacts).map(([name, s]) => ({ name, address: Keypair.fromSecret(s).publicKey() }));
  contacts.push({ name: "Anna (Guardian)", address: guardian.publicKey() });
  const ext = (kp: Keypair) => ({ kind: "External" as const, verifier: d.contracts.ed25519Verifier, publicKey: kp.rawPublicKey() });
  const spec: WalletSpec = {
    parent: ext(parent),
    guardianSigner: ext(guardian),
    guardian: guardian.publicKey(),
    duress: duress.publicKey(),
    contacts: contacts.map((c) => c.address),
    dailyLimit: DAILY_LIMIT_USD * USDC_UNIT,
    periodLedgers: d.periodLedgers,
    payeeDelayLedgers: d.payeeDelayLedgers,
    policies: { ...d.contracts, usdc: d.usdc.sac },
  };
  const txs: TxRecord[] = [];
  const salt = randomBytes(32);
  const account = contractIdFor(feePayer.publicKey(), salt, TESTNET.networkPassphrase);
  const dep = await submitFromFeePayer(relay, [deployWalletOp(feePayer.publicKey(), d.wasm.account.hash, salt, spec)]);
  txs.push({ label: "create wallet (constructor installs Rules 0-3, Guardian last)", hash: dep.hash, via: dep.via, ms: dep.ms, feeStroops: dep.feeStroops, ledger: dep.ledger });
  if (d.usdc.selfIssued && keys.issuer) {
    const issuer = Keypair.fromSecret(keys.issuer);
    const mint = await runCall(chain, relay, { contract: d.usdc.sac, method: "mint", args: [addr(account), i128(STARTING_BALANCE_USD * USDC_UNIT)] }, { classic: [issuer] });
    txs.push({ label: "faucet: mint test USDC to wallet", hash: mint.hash, via: mint.via, ms: mint.ms, feeStroops: mint.feeStroops, ledger: mint.ledger });
  }
  const demo = {
    account,
    parentSignerPublicKey: parent.publicKey(),
    guardian: guardian.publicKey(),
    duress: duress.publicKey(),
    contacts,
    scammer: Keypair.fromSecret(keys.demo.scammer).publicKey(),
  };
  return { account, demo, txs, spec };
}

/** A brand-new payee account with a USDC trustline (sponsored). */
export async function freshPayee(d: Deployments, relay: RelayConfig): Promise<Keypair> {
  const kp = Keypair.random();
  await submitFromFeePayer(
    relay,
    [
      Operation.createAccount({ destination: kp.publicKey(), startingBalance: "3" }),
      Operation.changeTrust({ asset: new Asset(d.usdc.code, d.usdc.issuer), source: kp.publicKey() }),
    ],
    [kp],
  );
  return kp;
}
