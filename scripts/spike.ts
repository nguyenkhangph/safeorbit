/**
 * Phase 1 Technical Spike (`pnpm spike`).
 *
 * 1. Toolchain versions.
 * 2. Testnet RPC: protocol version and measured ledger close time (used to
 *    calibrate `period_ledgers` and the new-payee delay).
 * 3. The OZ v0.8.0 testnet deployments listed in the spec exist on-chain.
 * 4. OZ Channels reachability (if CHANNELS_API_KEY is set).
 *
 * Writes .safeorbit/spike.json. Prints facts only; nothing is assumed.
 */
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Address, xdr } from "@stellar/stellar-sdk";
import { CHANNELS_URL, makeServer, OZ_TESTNET, TESTNET } from "@safeorbit/core";
import { bad, log, ok, STATE_DIR, step } from "./lib/env.js";

function version(cmd: string): string {
  try {
    return execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().split("\n")[0];
  } catch {
    return "not installed";
  }
}

async function contractExists(server: ReturnType<typeof makeServer>, id: string) {
  const key = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(id).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  const r = await server.getLedgerEntries(key);
  return r.entries.length > 0;
}

async function main() {
  const report: Record<string, unknown> = { at: new Date().toISOString() };

  step("Toolchain");
  const tools = {
    stellar: version("stellar --version"),
    rustc: version("rustc --version"),
    cargo: version("cargo --version"),
    node: process.version,
    pnpm: version("pnpm --version"),
    wasmTarget: version("rustup target list --installed").includes("wasm32v1-none") ? "wasm32v1-none" : "missing",
  };
  for (const [k, v] of Object.entries(tools)) log(`  ${k.padEnd(10)} ${v}`);
  report.tools = tools;

  step("Testnet RPC");
  const server = makeServer(TESTNET.rpcUrl);
  const net = await server.getNetwork();
  const a = await server.getLatestLedger();
  log(`  passphrase "${net.passphrase}", protocol ${a.protocolVersion}, ledger ${a.sequence}`);
  log("  measuring ledger close time over ~30s...");
  const t0 = Date.now();
  await new Promise((r) => setTimeout(r, 30_000));
  const b = await server.getLatestLedger();
  const ledgerSeconds = (Date.now() - t0) / 1000 / Math.max(1, b.sequence - a.sequence);
  log(`  ${b.sequence - a.sequence} ledgers in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${ledgerSeconds.toFixed(2)} s/ledger`);
  report.rpc = { protocol: a.protocolVersion, ledgerSeconds, sampleLedgers: b.sequence - a.sequence };

  step("OZ stellar-accounts 0.8.0 testnet deployments");
  const checks: Record<string, boolean> = {};
  for (const name of ["WEBAUTHN_VERIFIER", "ED25519_VERIFIER", "SPENDING_LIMIT_POLICY", "THRESHOLD_POLICY"] as const) {
    const id = OZ_TESTNET[name];
    checks[name] = await contractExists(server, id).catch(() => false);
    (checks[name] ? ok : bad)(`${name} ${id}`);
  }
  try {
    await server.getContractWasmByHash(Buffer.from(OZ_TESTNET.ACCOUNT_WASM_HASH, "hex"));
    checks.ACCOUNT_WASM_HASH = true;
    ok(`ACCOUNT_WASM_HASH ${OZ_TESTNET.ACCOUNT_WASM_HASH}`);
  } catch {
    checks.ACCOUNT_WASM_HASH = false;
    bad(`ACCOUNT_WASM_HASH ${OZ_TESTNET.ACCOUNT_WASM_HASH}`);
  }
  report.oz = checks;

  step("OpenZeppelin Channels");
  if (!process.env.CHANNELS_API_KEY) {
    log(`  CHANNELS_API_KEY not set. Get a free testnet key at ${CHANNELS_URL}/gen`);
    log("  SafeOrbit will use the funded fee-payer fallback for every transaction.");
    report.channels = "not configured";
  } else {
    const r = await fetch(CHANNELS_URL, { method: "GET" }).catch((e) => ({ status: String(e) }));
    log(`  ${CHANNELS_URL} -> ${"status" in r ? r.status : "?"}`);
    report.channels = "configured";
  }

  const needed = ["ED25519_VERIFIER", "SPENDING_LIMIT_POLICY", "THRESHOLD_POLICY"].every((k) => checks[k]);
  report.decision = needed ? "GO (Ed25519 path ready; Passkey must be verified in a browser)" : "BLOCKED: OZ deployments missing";
  step(`Decision: ${report.decision}`);

  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(join(STATE_DIR, "spike.json"), JSON.stringify(report, null, 2));
  if (!needed) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
