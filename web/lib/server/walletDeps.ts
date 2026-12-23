import "server-only";
import { randomBytes } from "node:crypto";
import { TESTNET, USDC_UNIT } from "@safeorbit/core";
import { runCall } from "@safeorbit/core/flow";
import { submitFromFeePayer } from "@safeorbit/core/relay";
import { read } from "@safeorbit/core/rpc";
import { addr, i128 } from "@safeorbit/core/scval";
import { chain, deployments, feePayer, issuer, relayConfig } from "./env";
import { liveInvite } from "./invites";
import { store } from "./store";
import type { CreateDeps } from "./walletCreate";

const STARTING_USD = 450n;

/** Message the Stellar SDK throws when a transaction's total fee overflows uint32. */
const SDK_OVERFLOW = "Total fee (baseFee * operations + resourceFee) exceeds the maximum uint32 value (4294967295). Got 8821478461.";

export function walletDeps(): CreateDeps {
  const cfg = relayConfig();
  // Demo/test switch: SAFEORBIT_SIMULATE_FEE_SPIKE=single (only the one-transaction
  // wallet is refused -> split setup) or =all (every deploy refused -> HTTP 503).
  const spike = process.env.SAFEORBIT_SIMULATE_FEE_SPIKE;
  let deploys = 0;
  return {
    liveInvite,
    claimInvite: store.claimInvite,
    releaseInvite: store.releaseInvite,
    setPending: store.setPending,
    finalizeInvite: store.finalizeInvite,
    addWallet: store.addWallet,
    deployments,
    deployer: () => feePayer().publicKey(),
    networkPassphrase: TESTNET.networkPassphrase,
    submit: async (ops) => {
      if ((spike === "single" && deploys++ === 0) || spike === "all") throw new Error(SDK_OVERFLOW);
      return submitFromFeePayer(cfg, ops);
    },
    mint: async (account) => {
      const d = deployments();
      const iss = issuer();
      if (!d.usdc.selfIssued || !iss) return undefined;
      const m = await runCall(chain(), cfg, { contract: d.usdc.sac, method: "mint", args: [addr(account), i128(STARTING_USD * USDC_UNIT)] }, { classic: [iss] });
      return m.hash;
    },
    read: (call) => read(chain(), call.contract, call.method, call.args),
    randomSalt: () => randomBytes(32),
    log: (m) => console.log(`[wallet] ${m}`),
  };
}

