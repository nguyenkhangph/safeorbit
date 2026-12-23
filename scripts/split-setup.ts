/**
 * Proves the fee-spike fallback on testnet: forces the single-transaction
 * wallet to "overflow", so the wallet is built with the split setup, then
 * reads its layout back and makes a real payment with the Parent's key.
 *   pnpm tsx scripts/split-setup.ts
 */
import { randomBytes } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, contractIdFor, RULE, TESTNET, USDC_UNIT, type WalletSpec } from "../core/src/index";
import { ed25519Signer } from "../core/src/auth";
import { NetworkCongestedError } from "../core/src/errors";
import { runCall } from "../core/src/flow";
import { addr, i128 } from "../core/src/scval";
import { deployWallet } from "../core/src/setup";
import { submitFromFeePayer } from "../core/src/relay";
import { read } from "../core/src/rpc";
import { chainAndRelay, log, ok, readKeys, requireDeployments } from "./lib/env";

async function main() {
  const d = requireDeployments();
  const { chain, relay } = await chainAndRelay();
  const fp = relay.feePayer;
  const parent = Keypair.random();
  const guardian = Keypair.random();
  const ext = (kp: Keypair) => ({ kind: "External" as const, verifier: d.contracts.ed25519Verifier, publicKey: kp.rawPublicKey() });
  const electric = d.demo!.contacts.find((c) => c.name === "Electric Utility")!.address;
  const spec: WalletSpec = {
    parent: ext(parent),
    guardianSigner: ext(guardian),
    guardian: guardian.publicKey(),
    duress: Keypair.random().publicKey(),
    contacts: [guardian.publicKey(), electric],
    dailyLimit: 80n * USDC_UNIT,
    periodLedgers: d.periodLedgers,
    payeeDelayLedgers: d.payeeDelayLedgers,
    policies: { ...d.contracts, usdc: d.usdc.sac },
  };
  const salt = randomBytes(32);
  const account = contractIdFor(fp.publicKey(), salt, TESTNET.networkPassphrase);
  const parentSign = (ruleId: number) => ({ smartAccount: { account, ruleId, signers: [ed25519Signer(parent, d.contracts.ed25519Verifier)] } });
  let forced = false;
  const t0 = Date.now();
  const res = await deployWallet(
    { deployer: fp.publicKey(), account, accountWasmHash: d.wasm.account.hash, salt, spec },
    {
      // Simulate the production fee spike ONCE, for the single-transaction path only.
      submit: async (ops) => {
        if (!forced) {
          forced = true;
          throw new NetworkCongestedError("Total fee exceeds the maximum uint32 value (4294967295). Got 8821478461 (simulated spike)");
        }
        return submitFromFeePayer(relay, ops);
      },
      runAdmin: (call) => runCall(chain, relay, call, parentSign(0)),
      read: (call) => read(chain, call.contract, call.method, call.args),
      log: (m) => log(m),
    },
  );
  ok(`wallet created in ${res.mode} mode: ${1 + res.steps.length} transactions, ${((Date.now() - t0) / 1000).toFixed(1)} s, layout verified`);
  log(`  create (Rule 0 = Parent): ${res.createTx}`);
  for (const t of res.steps) log(`  ${t.label}: ${t.hash}`);
  const keys = readKeys();
  const iss = Keypair.fromSecret((keys as { issuer: string }).issuer);
  const m = await runCall(chain, relay, { contract: d.usdc.sac, method: "mint", args: [addr(account), i128(20n * USDC_UNIT)] }, { classic: [iss] });
  ok(`minted $20 test USDC: ${m.hash}`);
  const t = await runCall(chain, relay, calls.transfer(d.usdc.sac, account, electric, 5n * USDC_UNIT), parentSign(RULE.DAILY));
  ok(`Parent paid $5 to Electric Utility from the split-setup wallet (Rule 1): ${t.hash}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
