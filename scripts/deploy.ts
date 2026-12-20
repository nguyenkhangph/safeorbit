/**
 * `pnpm deploy`: build the contracts, upload + deploy the 4 SafeOrbit policies
 * to Stellar testnet, set up test USDC, and write deployments.json +
 * DEPLOYMENTS.md. Every id and hash written here comes from the network.
 *
 *   --skip-build     use existing wasm in contracts/target
 *   --usdc=circle    use Circle's testnet USDC SAC instead of self-issued
 */
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Address, Asset, hash, Keypair, Operation, xdr } from "@stellar/stellar-sdk";
import {
  contractIdFor,
  ledgersFor,
  OZ_TESTNET,
  TESTNET,
  type Deployments,
  type TxRecord,
  type WasmInfo,
} from "@safeorbit/core";
import { submitFromFeePayer } from "@safeorbit/core/relay";
import { chainAndRelay, friendbot, log, ok, readDeployments, readKeys, ROOT, step, writeDeployments, writeKeys } from "./lib/env.js";
import { writeDeploymentsMd } from "./lib/report.js";

const args = new Set(process.argv.slice(2));
const WASM_DIR = join(ROOT, "contracts/target/wasm32v1-none/release");
const CRATES = {
  account: "safeorbit_account",
  freeze: "safeorbit_emergency_freeze",
  allowlist: "safeorbit_payee_allowlist",
  timelock: "safeorbit_new_payee_timelock",
  guard: "safeorbit_function_guard",
} as const;

function build() {
  step("Building contracts (wasm32v1-none, release)");
  const hasStellar = (() => {
    try {
      execSync("stellar --version", { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  })();
  const cmd = hasStellar
    ? "stellar contract build --manifest-path contracts/Cargo.toml"
    : "cargo build --manifest-path contracts/Cargo.toml --target wasm32v1-none --release " +
      Object.values(CRATES).map((c) => `-p ${c.replace(/_/g, "-")}`).join(" ");
  log(`  $ ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: "inherit" });
}

async function main() {
  if (!args.has("--skip-build")) build();
  const { chain, relay, feePayer } = await chainAndRelay();
  const txs: TxRecord[] = [];
  const rec = (label: string, r: { hash: string; via: "channels" | "fee-payer"; ms: number; feeStroops?: string; ledger?: number }) => {
    txs.push({ label, hash: r.hash, via: r.via, ms: r.ms, feeStroops: r.feeStroops, ledger: r.ledger });
    ok(`${label}: ${r.hash} (${r.ms} ms, fee ${r.feeStroops ?? "?"} stroops)`);
  };

  step("Uploading wasm");
  const wasm = {} as Record<keyof typeof CRATES, WasmInfo>;
  for (const [key, crate] of Object.entries(CRATES) as Array<[keyof typeof CRATES, string]>) {
    const file = join(WASM_DIR, `${crate}.wasm`);
    if (!existsSync(file)) throw new Error(`Missing ${file}. Build the contracts first.`);
    const bytes = readFileSync(file);
    const wasmHash = Buffer.from(hash(bytes)).toString("hex");
    wasm[key] = { hash: wasmHash, sizeBytes: bytes.length };
    const exists = await chain.server.getContractWasmByHash(Buffer.from(wasmHash, "hex")).then(() => true, () => false);
    if (exists) {
      log(`  ${key}: already uploaded (${wasmHash.slice(0, 12)}..., ${(bytes.length / 1024).toFixed(1)} KB)`);
      continue;
    }
    rec(`upload ${key} wasm (${(bytes.length / 1024).toFixed(1)} KB)`, await submitFromFeePayer(relay, [Operation.uploadContractWasm({ wasm: bytes })]));
  }

  step("Deploying the 4 SafeOrbit policies (shared by all wallets)");
  const contracts = {} as Record<"freeze" | "allowlist" | "timelock" | "guard", string>;
  for (const key of ["freeze", "allowlist", "timelock", "guard"] as const) {
    const salt = randomBytes(32);
    const id = contractIdFor(feePayer.publicKey(), salt, TESTNET.networkPassphrase);
    rec(
      `deploy ${key} policy`,
      await submitFromFeePayer(relay, [
        Operation.createCustomContract({ address: new Address(feePayer.publicKey()), wasmHash: Buffer.from(wasm[key].hash, "hex"), salt }),
      ]),
    );
    contracts[key] = id;
    log(`  ${key}: ${id}`);
  }

  step("Test USDC");
  let usdc: Deployments["usdc"];
  if (args.has("--usdc=circle")) {
    const [code, issuer] = OZ_TESTNET.CIRCLE_USDC.split(":");
    const sac = new Asset(code, issuer).contractId(TESTNET.networkPassphrase);
    usdc = { code, issuer, sac, selfIssued: false };
    log(`  Circle USDC SAC ${sac}`);
  } else {
    const keys = readKeys();
    const issuer = keys.issuer ? Keypair.fromSecret(keys.issuer) : Keypair.random();
    if (!keys.issuer) {
      await friendbot(issuer.publicKey());
      writeKeys({ ...readKeys(), issuer: issuer.secret() });
    }
    const asset = new Asset("USDC", issuer.publicKey());
    const sac = asset.contractId(TESTNET.networkPassphrase);
    const exists = await chain.server
      .getLedgerEntries(
        xdr.LedgerKey.contractData(
          new xdr.LedgerKeyContractData({
            contract: new Address(sac).toScAddress(),
            key: xdr.ScVal.scvLedgerKeyContractInstance(),
            durability: xdr.ContractDataDurability.persistent,
          }),
        ),
      )
      .then((r) => r.entries.length > 0);
    if (!exists) rec("deploy test USDC SAC", await submitFromFeePayer(relay, [Operation.createStellarAssetContract({ asset })]));
    usdc = { code: "USDC", issuer: issuer.publicKey(), sac, selfIssued: true };
    log(`  self-issued test USDC ${issuer.publicKey()} -> SAC ${sac}`);
  }

  const spike = existsSync(join(ROOT, ".safeorbit/spike.json"))
    ? JSON.parse(readFileSync(join(ROOT, ".safeorbit/spike.json"), "utf8"))
    : null;
  const ledgerSeconds = Number(process.env.LEDGER_SECONDS ?? spike?.rpc?.ledgerSeconds ?? 5);
  const previous = readDeployments();
  const d: Deployments = {
    network: "testnet",
    createdAt: new Date().toISOString(),
    ledgerSeconds,
    periodLedgers: ledgersFor(24 * 3600, ledgerSeconds),
    payeeDelayLedgers: ledgersFor(Number(process.env.PAYEE_DELAY_SECONDS ?? 3600), ledgerSeconds),
    wasm,
    contracts: {
      ...contracts,
      ed25519Verifier: process.env.ED25519_VERIFIER ?? OZ_TESTNET.ED25519_VERIFIER,
      spendingLimit: process.env.SPENDING_LIMIT_POLICY ?? OZ_TESTNET.SPENDING_LIMIT_POLICY,
      threshold: process.env.THRESHOLD_POLICY ?? OZ_TESTNET.THRESHOLD_POLICY,
    },
    usdc,
    txs: [...(previous?.txs ?? []).filter((t) => !t.label.startsWith("upload") && !t.label.startsWith("deploy")), ...txs],
  };
  writeDeployments(d);
  writeDeploymentsMd(d);
  step("Wrote deployments.json and DEPLOYMENTS.md");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
