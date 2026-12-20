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
import { calls, read, usd } from "@safeorbit/core";
import { bad, chainAndRelay, ok, requireDeployments, step, writeDeployments } from "./lib/env.js";
import { writeDeploymentsMd } from "./lib/report.js";
import { createDemoWallet } from "./lib/wallet.js";

async function main() {
  const d = requireDeployments();
  const { chain, relay, feePayer } = await chainAndRelay();
  step("Deploying the wallet (1 tx: all rules, Guardian added to Rule 0 last)");
  const w = await createDemoWallet(d, chain, relay, feePayer);
  for (const t of w.txs) ok(`${t.label}: ${t.hash} (${t.ms} ms)`);
  d.txs.push(...w.txs);

  step("Verifying rules on-chain");
  const count = await read<number>(chain, w.account, "get_context_rules_count");
  (count === 4 ? ok : bad)(`rules count = ${count}`);
  const names = ["admin", "daily-spend", "co-sign", "contacts"];
  for (let i = 0; i < 4; i++) {
    const rule = await read<{ name: string; signers: unknown[]; policies: string[] }>(chain, w.account, "get_context_rule", calls.rule(w.account, i).args);
    (rule.name === names[i] ? ok : bad)(`Rule ${i} "${rule.name}" signers=${rule.signers.length} policies=${rule.policies.length}`);
  }
  const bal = await read<bigint>(chain, d.usdc.sac, "balance", calls.balance(d.usdc.sac, w.account).args);
  ok(`balance ${usd(bal)}`);
  d.demo = w.demo;
  writeDeployments(d);
  writeDeploymentsMd(d);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
