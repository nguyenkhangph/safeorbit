/**
 * Network constants and deployment records.
 *
 * Addresses under OZ_TESTNET come from the smart-account-kit deployment notes
 * for stellar-accounts 0.8 (2026-10-25). `pnpm spike` checks every one of them
 * against the live testnet before anything relies on it.
 */
export const TESTNET = {
  rpcUrl: process.env.SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  friendbotUrl: process.env.FRIENDBOT_URL ?? "https://friendbot.stellar.org",
  explorerTx: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  explorerContract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
} as const;

export const OZ_TESTNET = {
  ACCOUNT_WASM_HASH: "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
  WEBAUTHN_VERIFIER: "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F",
  ED25519_VERIFIER: "CAAVTMCBXEIBPR64EAASKFXERVPYFZA2JYP5A3BG6PESWEFUJX5IHKN4",
  SPENDING_LIMIT_POLICY: "CC3CEYQAP6NPNFIYSWL5MVZRCPJZGWX4XO7WDEJOUVGO2FZX5OONYPA5",
  THRESHOLD_POLICY: "CAZ2WFUDXGX265LOEARFEOYYUL6F4BYWXZLGUAWZNJY3MRFPNLSZVS4S",
  CIRCLE_USDC: "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
} as const;

export const CHANNELS_URL = process.env.CHANNELS_URL ?? "https://channels.openzeppelin.com/testnet";

/** 1 USDC = 10^7 base units (Stellar assets have 7 decimals). */
export const USDC_UNIT = 10_000_000n;

/** SafeOrbit rule ids, fixed by the account constructor. */
export const RULE = { ADMIN: 0, DAILY: 1, COSIGN: 2, CONTACTS: 3 } as const;

/**
 * Ledger-based periods. `period_ledgers` and the payee delay are derived from
 * the measured average ledger close time (see scripts/spike.ts), never from
 * wall-clock timestamps inside contracts.
 */
export function ledgersFor(seconds: number, ledgerSeconds: number): number {
  return Math.max(1, Math.round(seconds / ledgerSeconds));
}

export interface WasmInfo {
  hash: string;
  sizeBytes: number;
}

export interface TxRecord {
  label: string;
  hash: string;
  via: "channels" | "fee-payer";
  ms: number;
  feeStroops?: string;
  ledger?: number;
}

export interface Deployments {
  network: "testnet";
  createdAt: string;
  ledgerSeconds: number;
  periodLedgers: number;
  payeeDelayLedgers: number;
  wasm: Record<"account" | "freeze" | "allowlist" | "timelock" | "guard", WasmInfo>;
  contracts: {
    freeze: string;
    allowlist: string;
    timelock: string;
    guard: string;
    ed25519Verifier: string;
    spendingLimit: string;
    threshold: string;
  };
  usdc: {
    code: string;
    issuer: string;
    sac: string;
    /** true when SafeOrbit issued its own test USDC (Circle faucet not used). */
    selfIssued: boolean;
  };
  txs: TxRecord[];
  demo?: DemoWallet;
}

/** Public data about the demo wallet created by scripts/seed.ts. */
export interface DemoWallet {
  account: string;
  parentSignerPublicKey: string;
  guardian: string;
  duress: string;
  contacts: Array<{ name: string; address: string }>;
  scammer: string;
}
