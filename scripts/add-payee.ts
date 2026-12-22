/**
 * Creates one more real demo payee (testnet account + USDC trustline) for the
 * Guardian's quick-pick list. Recorded under deployments.json demo.extraPayees,
 * kept apart from demo.contacts so `pnpm verify` checks stay unchanged.
 *   pnpm tsx scripts/add-payee.ts "Local Grocery"
 */
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { submitFromFeePayer } from "../core/src/relay";
import { chainAndRelay, log, ok, readKeys, requireDeployments, writeDeployments, writeKeys } from "./lib/env";

async function main() {
  const name = process.argv[2] ?? "Local Grocery";
  const d = requireDeployments();
  if (!d.demo) throw new Error("run pnpm seed first");
  const extra = (d.demo as { extraPayees?: Array<{ name: string; address: string }> }).extraPayees ?? [];
  if (extra.some((p) => p.name === name)) {
    log(`${name} already exists: ${extra.find((p) => p.name === name)!.address}`);
    return;
  }
  const { relay } = await chainAndRelay();
  const kp = Keypair.random();
  const usdc = new Asset(d.usdc.code, d.usdc.issuer);
  const r = await submitFromFeePayer(
    relay,
    [Operation.createAccount({ destination: kp.publicKey(), startingBalance: "3" }), Operation.changeTrust({ asset: usdc, source: kp.publicKey() })],
    [kp],
  );
  ok(`created ${name} ${kp.publicKey()} (account + USDC trustline): ${r.hash}`);
  const keys = readKeys();
  writeKeys({ ...keys, extraPayees: { ...((keys as { extraPayees?: Record<string, string> }).extraPayees ?? {}), [name]: kp.secret() } } as typeof keys);
  (d.demo as { extraPayees?: Array<{ name: string; address: string; createTx?: string }> }).extraPayees = [...extra, { name, address: kp.publicKey(), createTx: r.hash }];
  writeDeployments(d);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
