/**
 * `pnpm demo`: the one command.
 *
 *   1. checks the testnet RPC,
 *   2. builds + deploys the contracts if deployments.json is missing,
 *   3. seeds the demo cast and creates the demo wallet if needed,
 *   4. runs the live E2E scenarios and `pnpm verify`,
 *   5. starts the web app on http://localhost:3000 (skip with --no-web).
 *
 * Re-running reuses existing deployments; pass --fresh to start over.
 */
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeServer, TESTNET } from "@safeorbit/core";
import { DEPLOYMENTS_JSON, log, readDeployments, readKeys, ROOT, step } from "./lib/env.js";

const argv = new Set(process.argv.slice(2));

function run(script: string, ...args: string[]) {
  const r = spawnSync("pnpm", ["exec", "tsx", join("scripts", script), ...args], { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) {
    console.error(`\n${script} failed (exit ${r.status}).`);
    process.exit(r.status ?? 1);
  }
}

async function main() {
  const t0 = Date.now();
  step("Checking Stellar testnet RPC");
  const l = await makeServer(TESTNET.rpcUrl).getLatestLedger();
  log(`  ledger ${l.sequence}, protocol ${l.protocolVersion}`);
  if (!process.env.CHANNELS_API_KEY) log("  (CHANNELS_API_KEY not set: using the funded fee-payer for every transaction)");

  if (argv.has("--fresh")) {
    rmSync(DEPLOYMENTS_JSON, { force: true });
    rmSync(join(ROOT, ".safeorbit/keys.json"), { force: true });
  }
  if (!readDeployments()) {
    const prebuilt = existsSync(join(ROOT, "contracts/target/wasm32v1-none/release/safeorbit_account.wasm"));
    run("deploy.ts", ...(prebuilt && !argv.has("--build") ? ["--skip-build"] : []));
  }
  if (!readKeys().demo) run("seed.ts");
  if (!readDeployments()?.demo) run("setup-wallet.ts");
  if (!argv.has("--no-e2e")) run("e2e.ts");
  run("verify-onchain.ts");
  log(`\nReady in ${((Date.now() - t0) / 1000).toFixed(0)}s.`);

  if (!argv.has("--no-web")) {
    step("Starting the web app on http://localhost:3000");
    spawnSync("pnpm", ["--filter", "web", "dev"], { cwd: ROOT, stdio: "inherit" });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
