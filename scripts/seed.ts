/**
 * `pnpm seed`: creates the demo cast on testnet (all English names):
 *   Guardian (Anna), the Parent's freeze-only duress key, and payees
 *   "Electric Utility", "City Pharmacy", "Plumber Joe" and an unknown
 *   "scammer". Payees get a USDC trustline so a rejection is always the
 *   wallet's policy, never a missing trustline.
 *
 * The fee payer creates every account (gasless for the family).
 */
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { submitFromFeePayer } from "@safeorbit/core/relay";
import { chainAndRelay, log, ok, readKeys, requireDeployments, step, writeKeys } from "./lib/env.js";

export const CONTACT_NAMES = ["Electric Utility", "City Pharmacy"] as const;

async function main() {
  const d = requireDeployments();
  const { relay } = await chainAndRelay();
  const keys = readKeys();
  if (keys.demo && !process.argv.includes("--fresh")) {
    log("Demo cast already exists (use --fresh to recreate).");
    return;
  }
  const usdc = new Asset(d.usdc.code, d.usdc.issuer);
  const cast = {
    guardian: Keypair.random(),
    duress: Keypair.random(),
    electric: Keypair.random(),
    pharmacy: Keypair.random(),
    plumber: Keypair.random(),
    scammer: Keypair.random(),
  };
  step("Creating demo accounts (fee payer sponsors XLM reserves)");
  const ops = [];
  for (const [name, kp] of Object.entries(cast)) {
    ops.push(Operation.createAccount({ destination: kp.publicKey(), startingBalance: "3" }));
    if (name !== "duress") ops.push(Operation.changeTrust({ asset: usdc, source: kp.publicKey() }));
  }
  const signers = Object.entries(cast)
    .filter(([n]) => n !== "duress")
    .map(([, kp]) => kp);
  const r = await submitFromFeePayer(relay, ops, signers);
  ok(`created ${Object.keys(cast).length} accounts + trustlines: ${r.hash}`);

  writeKeys({
    ...readKeys(),
    demo: {
      parent: Keypair.random().secret(), // Parent's device key (never a Stellar account)
      guardian: cast.guardian.secret(),
      duress: cast.duress.secret(),
      contacts: { "Electric Utility": cast.electric.secret(), "City Pharmacy": cast.pharmacy.secret() },
      plumber: cast.plumber.secret(),
      scammer: cast.scammer.secret(),
    },
  });
  for (const [n, kp] of Object.entries(cast)) log(`  ${n.padEnd(9)} ${kp.publicKey()}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
