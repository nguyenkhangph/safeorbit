import "server-only";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env";

/**
 * Off-chain coordination data (no secrets, no PINs): which wallets a
 * Guardian looks after, contact display names, pending approval requests and
 * coercion alerts. Everything that matters for money is on-chain.
 *
 * Stored in a private Vercel Blob when deployed, or as JSON in web/.data
 * (git-ignored) locally.
 */
export interface WalletRecord {
  account: string;
  guardian: string;
  parentName: string;
  guardianName: string;
  guardianPhone?: string;
  createdAt: string;
  createTx: string;
  names: Record<string, string>;
}

export interface Approval {
  id: string;
  wallet: string;
  guardian: string;
  kind: "fast_track" | "cosign";
  payee: string;
  payeeName: string;
  amount?: string;
  /** cosign only: everything the Guardian needs to add a signature. */
  cosign?: { func: string; entry: string; validUntil: number; parentSig: string; parentKey: string };
  createdAt: string;
  status: "pending" | "approved" | "rejected";
  txHash?: string;
}

export interface Alert {
  id: string;
  wallet: string;
  guardian: string;
  attemptedPayee: string;
  attemptedPayeeName?: string;
  amount?: string;
  freezeTx: string;
  createdAt: string;
  acknowledged?: boolean;
}

interface Data {
  usedInvites: string[];
  wallets: WalletRecord[];
  approvals: Approval[];
  alerts: Alert[];
}

/*
 * Backends:
 *  - Vercel Blob (private, uncached) when BLOB_READ_WRITE_TOKEN is set: shared
 *    across serverless instances. Read on every request, written after a change.
 *  - Otherwise a JSON file in web/.data (local `pnpm demo`).
 */
const DIR = join(ROOT, "web/.data");
const FILE = join(DIR, "store.json");
const BLOB_PATH = "safeorbit/store.json";
const useBlob = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const empty = (): Data => ({ usedInvites: [], wallets: [], approvals: [], alerts: [] });

async function load(): Promise<Data> {
  if (useBlob()) {
    const { get } = await import("@vercel/blob");
    const r = await get(BLOB_PATH, { access: "private", useCache: false }).catch(() => null);
    if (!r) return empty();
    return { ...empty(), ...(JSON.parse(await new Response(r.stream).text()) as Data) };
  }
  try {
    return existsSync(FILE) ? { ...empty(), ...JSON.parse(readFileSync(FILE, "utf8")) } : empty();
  } catch {
    return empty();
  }
}

async function save(d: Data) {
  if (useBlob()) {
    const { put } = await import("@vercel/blob");
    await put(BLOB_PATH, JSON.stringify(d), {
      access: "private",
      allowOverwrite: true,
      addRandomSuffix: false,
      contentType: "application/json",
    });
    return;
  }
  mkdirSync(DIR, { recursive: true });
  writeFileSync(FILE, JSON.stringify(d, null, 2));
}

async function mutate(fn: (d: Data) => void) {
  const d = await load();
  fn(d);
  await save(d);
}

export const store = {
  inviteUsed: async (id: string) => (await load()).usedInvites.includes(id),
  markInviteUsed: (id: string) => mutate((d) => void d.usedInvites.push(id)),
  addWallet: (w: WalletRecord) => mutate((d) => void d.wallets.push(w)),
  wallet: async (account: string) => (await load()).wallets.find((w) => w.account === account),
  walletsOf: async (guardian: string) => (await load()).wallets.filter((w) => w.guardian === guardian),
  setName: (account: string, address: string, name: string) =>
    mutate((d) => {
      const w = d.wallets.find((x) => x.account === account);
      if (w) w.names[address] = name;
    }),
  addApproval: (a: Approval) => mutate((d) => void d.approvals.push(a)),
  approval: async (id: string) => (await load()).approvals.find((a) => a.id === id),
  approvalsOf: async (guardian: string) => (await load()).approvals.filter((a) => a.guardian === guardian),
  approvalsFor: async (wallet: string) => (await load()).approvals.filter((a) => a.wallet === wallet),
  updateApproval: (id: string, patch: Partial<Approval>) =>
    mutate((d) => {
      const a = d.approvals.find((x) => x.id === id);
      if (a) Object.assign(a, patch);
    }),
  addAlert: (a: Alert) => mutate((d) => void d.alerts.push(a)),
  alertsOf: async (guardian: string) => (await load()).alerts.filter((a) => a.guardian === guardian),
  ackAlert: (id: string) =>
    mutate((d) => {
      const a = d.alerts.find((x) => x.id === id);
      if (a) a.acknowledged = true;
    }),
};
