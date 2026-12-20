/**
 * `pnpm e2e`: the 6 demo scenarios against LIVE Stellar testnet, straight
 * through the contracts (no web UI), so it doubles as the "direct-CLI bypass"
 * test: every rejection below is enforced on-chain.
 *
 * Prints every tx hash and every rejection code, and writes DEPLOYMENTS.md.
 */
import { Keypair } from "@stellar/stellar-sdk";
import {
  calls,
  ed25519Signer,
  ERROR_NAME,
  read,
  readRaw,
  RULE,
  USDC_UNIT,
  usd,
  type Call,
} from "@safeorbit/core";
import { expectRejected, runCall, type Signing } from "@safeorbit/core/flow";
import { addr } from "@safeorbit/core/scval";
import { bad, chainAndRelay, log, ok, readKeys, requireDeployments, step, writeDeployments } from "./lib/env.js";
import { writeDeploymentsMd, type E2EResult } from "./lib/report.js";
import { createDemoWallet, freshPayee } from "./lib/wallet.js";

async function main() {
  const d = requireDeployments();
  const keys = readKeys();
  if (!keys.demo) throw new Error("Run `pnpm seed` first.");
  const { chain, relay, feePayer } = await chainAndRelay();
  const { relay: fallbackRelay } = await chainAndRelay({ forceFeePayer: true });

  // Each run uses a brand-new wallet and a brand-new "Plumber Joe", so the
  // daily window and the cooling-down state never leak between runs.
  // Keep deployment txs; replace the wallet/e2e txs of earlier runs.
  d.txs = d.txs.filter((t) => !t.label.startsWith("e2e:") && !t.label.startsWith("create wallet") && !t.label.startsWith("faucet"));
  step("Creating a fresh wallet for this run");
  const fresh = await createDemoWallet(d, chain, relay, feePayer);
  for (const t of fresh.txs) ok(`${t.label}: ${t.hash}`);
  d.txs.push(...fresh.txs);
  d.demo = fresh.demo;
  const account = fresh.account;
  const usdcId = d.usdc.sac;
  const parent = ed25519Signer(Keypair.fromSecret(keys.demo.parent), d.contracts.ed25519Verifier);
  const guardianKp = Keypair.fromSecret(keys.demo.guardian);
  const guardian = ed25519Signer(guardianKp, d.contracts.ed25519Verifier);
  const duress = Keypair.fromSecret(keys.demo.duress);
  const electric = fresh.demo.contacts.find((c) => c.name === "Electric Utility")!.address;
  const anna = fresh.demo.contacts.find((c) => c.name.startsWith("Anna"))!.address;
  const scammer = fresh.demo.scammer;
  const plumber = (await freshPayee(d, relay)).publicKey();

  const asParent = (ruleId: number): Signing => ({ smartAccount: { account, ruleId, signers: [parent] } });
  const result: E2EResult = { at: new Date().toISOString(), scenarios: [] };
  let scenario: E2EResult["scenarios"][number];
  const begin = (name: string) => {
    step(name);
    scenario = { name, txs: [], rejections: [] };
    result.scenarios.push(scenario);
  };
  const tx = async (label: string, call: Call, signing: Signing, useFallback = false) => {
    const r = await runCall(chain, useFallback ? fallbackRelay : relay, call, signing);
    ok(`${label}: ${r.hash} via ${r.via}${r.fallbackReason ? ` (${r.fallbackReason})` : ""} in ${(r.ms / 1000).toFixed(1)}s`);
    scenario.txs.push({ label, hash: r.hash, via: r.via, ms: r.ms });
    d.txs.push({ label: `e2e: ${label}`, hash: r.hash, via: r.via, ms: r.ms, feeStroops: r.feeStroops, ledger: r.ledger });
    return r;
  };
  const reject = async (label: string, call: Call, signing: Signing, code: number) => {
    const e = await expectRejected(chain, call, signing, code);
    ok(`${label}: rejected ${ERROR_NAME[code]} (${code}) - ${e.friendly?.title ?? ""}`);
    scenario.rejections.push({ label, code, name: ERROR_NAME[code] ?? "?" });
  };
  const balance = () => read<bigint>(chain, usdcId, "balance", calls.balance(usdcId, account).args);

  log(`Wallet ${account}, balance ${usd(await balance())}`);

  begin("1. Trusted transfer");
  await tx("Send $20.00 to Electric Utility (Rule 1)", calls.transfer(usdcId, account, electric, 20n * USDC_UNIT), asParent(RULE.DAILY));

  begin("2. Scam attempt blocked");
  await reject("Send $50.00 to unknown scammer address", calls.transfer(usdcId, account, scammer, 50n * USDC_UNIT), asParent(RULE.DAILY), 5011);
  await reject("Same scam with Parent + Guardian on Rule 2", calls.transfer(usdcId, account, scammer, 50n * USDC_UNIT), {
    smartAccount: { account, ruleId: RULE.COSIGN, signers: [parent, guardian] },
  }, 5011);

  begin("3. New contact must cool down");
  await tx("Parent adds Plumber Joe via Rule 3 (request_payee)", calls.requestPayee(d.contracts.allowlist, account, plumber), asParent(RULE.CONTACTS));
  await reject("Send $15.00 to Plumber Joe right away", calls.transfer(usdcId, account, plumber, 15n * USDC_UNIT), asParent(RULE.DAILY), 5021);
  const rule1 = await readRaw(chain, account, "get_context_rule", calls.rule(account, RULE.DAILY).args);
  await reject(
    "Parent tries to uninstall the allowlist through Rule 3",
    { contract: d.contracts.allowlist, method: "uninstall", args: [rule1, addr(account)] },
    asParent(RULE.CONTACTS),
    5031,
  );

  begin("4. Guardian 1-tap approval");
  await tx("Guardian fast_track(Plumber Joe)", calls.fastTrack(d.contracts.timelock, account, plumber), { classic: [guardianKp] });
  await tx("Send $15.00 to Plumber Joe", calls.transfer(usdcId, account, plumber, 15n * USDC_UNIT), asParent(RULE.DAILY));

  begin("5. Duress PIN: silent freeze");
  await tx("Duress key freezes Rules 1 and 2", calls.freeze(d.contracts.freeze, account, duress.publicKey()), { classic: [duress] });
  await reject("Coerced send $40.00 to Electric Utility", calls.transfer(usdcId, account, electric, 40n * USDC_UNIT), asParent(RULE.DAILY), 5001);
  await reject("Attacker (Parent's phone) tries to unfreeze", calls.unfreeze(d.contracts.freeze, account, duress.publicKey()), { classic: [duress] }, 5003);
  await reject("Parent picks Rule 0 alone to bypass", calls.transfer(usdcId, account, scammer, 10n * USDC_UNIT), asParent(RULE.ADMIN), 3002);

  begin("6. Guardian unfreezes; limits and co-sign");
  await tx("Guardian unfreezes", calls.unfreeze(d.contracts.freeze, account, guardianKp.publicKey()), { classic: [guardianKp] });
  await reject("Send $60.00 more today on Rule 1 (over $80 limit)", calls.transfer(usdcId, account, electric, 60n * USDC_UNIT), asParent(RULE.DAILY), 3221);
  await reject("Same $60.00 on Rule 2 with Parent only", calls.transfer(usdcId, account, anna, 60n * USDC_UNIT), asParent(RULE.COSIGN), 3202);
  await tx("Send $60.00 to Anna on Rule 2 (Parent + Guardian)", calls.transfer(usdcId, account, anna, 60n * USDC_UNIT), {
    smartAccount: { account, ruleId: RULE.COSIGN, signers: [parent, guardian] },
  });
  await tx("Send $1.00 to Electric Utility via fee-payer fallback (Channels skipped)", calls.transfer(usdcId, account, electric, USDC_UNIT), asParent(RULE.DAILY), true);

  if (process.argv.includes("--latency")) {
    begin("Latency sample: 10 x $0.10 transfers");
    for (let i = 0; i < 10; i++) {
      await tx(`latency #${i + 1}: send $0.10 to City Pharmacy`, calls.transfer(usdcId, account, fresh.demo.contacts[1].address, USDC_UNIT / 10n), asParent(RULE.DAILY));
    }
  }

  const frozen = await read<boolean>(chain, d.contracts.freeze, "is_frozen", calls.isFrozen(d.contracts.freeze, account).args);
  (frozen ? bad : ok)(`wallet is ${frozen ? "still frozen" : "active"}; balance ${usd(await balance())}`);

  const txCount = result.scenarios.reduce((n, s) => n + s.txs.length, 0);
  const codes = [...new Set(result.scenarios.flatMap((s) => s.rejections.map((r) => r.code)))];
  step(`E2E done: ${txCount} transactions, rejection codes ${codes.join(", ")}`);
  writeDeployments(d);
  writeDeploymentsMd(d, result);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
