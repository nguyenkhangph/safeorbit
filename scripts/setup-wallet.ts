/**
 * `pnpm setup-wallet`: creates the demo SafeOrbit wallet on testnet in ONE
 * transaction. The SafeOrbitAccount constructor:
 *   1. creates Rule 0 `admin` (Default) with the Parent,
 *   2. creates Rule 1 `daily-spend`: Freeze -> Allowlist -> Timelock -> OZ spending_limit,
 *   3. creates Rule 2 `co-sign`: Freeze -> Allowlist -> OZ simple_threshold(2),
 *   4. creates Rule 3 `contacts`: FunctionGuard,
 *   5. adds the Guardian to Rule 0 LAST.
 * Then mints $450 test USDC to the wallet and verifies the rules on-chain.
 */
import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import {
  calls,
  contractIdFor,
  deployWalletOp,
  read,
  TESTNET,
  USDC_UNIT,
  usd,
  type WalletSpec,
} from "@safeorbit/core";
import { runCall } from "@safeorbit/core/flow";
import { submitFromFeePayer } from "@safeorbit/core/relay";
import { addr, i128 } from "@safeorbit/core/scval";
import { bad, chainAndRelay, log, ok, readKeys, requireDeployments, step, writeDeployments } from "./lib/env.js";
import { writeDeploymentsMd } from "./lib/report.js";

export const DAILY_LIMIT_USD = 80n;
export const STARTING_BALANCE_USD = 450n;

async function main() {
  const d = requireDeployments();
  const keys = readKeys();
  if (!keys.demo) throw new Error("Run `pnpm seed` first.");
  const { chain, relay, feePayer } = await chainAndRelay();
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

  step("Deploying the wallet (1 tx: all rules, Guardian added to Rule 0 last)");
  const salt = randomBytes(32);
  const account = contractIdFor(feePayer.publicKey(), salt, TESTNET.networkPassphrase);
  const dep = await submitFromFeePayer(relay, [deployWalletOp(feePayer.publicKey(), d.wasm.account.hash, salt, spec)]);
  ok(`wallet ${account}: ${dep.hash} (${dep.ms} ms)`);
  d.txs.push({ label: "create wallet (constructor installs Rules 0-3)", hash: dep.hash, via: dep.via, ms: dep.ms, feeStroops: dep.feeStroops, ledger: dep.ledger });

  if (d.usdc.selfIssued && keys.issuer) {
    step(`Faucet: minting ${usd(STARTING_BALANCE_USD * USDC_UNIT)} test USDC to the wallet`);
    const issuer = Keypair.fromSecret(keys.issuer);
    const mint = await runCall(chain, relay, { contract: d.usdc.sac, method: "mint", args: [addr(account), i128(STARTING_BALANCE_USD * USDC_UNIT)] }, { classic: [issuer] });
    ok(`mint: ${mint.hash} via ${mint.via}`);
    d.txs.push({ label: "faucet: mint test USDC to wallet", hash: mint.hash, via: mint.via, ms: mint.ms, feeStroops: mint.feeStroops, ledger: mint.ledger });
  } else {
    log("  Circle USDC selected: fund the wallet from https://faucet.circle.com (testnet).");
  }

  step("Verifying rules on-chain");
  const count = await read<number>(chain, account, "get_context_rules_count");
  (count === 4 ? ok : bad)(`rules count = ${count}`);
  const names = ["admin", "daily-spend", "co-sign", "contacts"];
  for (let i = 0; i < 4; i++) {
    const rule = await read<{ name: string; signers: unknown[]; policies: string[] }>(chain, account, "get_context_rule", calls.rule(account, i).args);
    ok(`Rule ${i} "${rule.name}" signers=${rule.signers.length} policies=${rule.policies.length}`);
    if (rule.name !== names[i]) bad(`expected name ${names[i]}`);
  }
  const bal = await read<bigint>(chain, d.usdc.sac, "balance", calls.balance(d.usdc.sac, account).args);
  ok(`balance ${usd(bal)}`);

  d.demo = {
    account,
    parentSignerPublicKey: parent.publicKey(),
    guardian: guardian.publicKey(),
    duress: duress.publicKey(),
    contacts,
    scammer: Keypair.fromSecret(keys.demo.scammer).publicKey(),
  };
  writeDeployments(d);
  writeDeploymentsMd(d);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
