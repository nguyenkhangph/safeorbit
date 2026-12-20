import "server-only";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env";

/**
 * Off-chain coordination data (no secrets, no PINs): which wallets a
 * Guardian looks after, contact display names, pending approval requests and
 * coercion alerts. Everything that matters for money is on-chain.
 *
 * Stored as JSON in web/.data (git-ignored). On serverless hosts without a
 * persistent disk this falls back to memory (documented in README).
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

const DIR = join(ROOT, "web/.data");
const FILE = join(DIR, "store.json");
let memory: Data | null = null;

function load(): Data {
  if (memory) return memory;
  try {
    memory = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : null;
  } catch {
    memory = null;
  }
  memory ??= { usedInvites: [], wallets: [], approvals: [], alerts: [] };
  return memory;
}

function save() {
  try {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(FILE, JSON.stringify(memory, null, 2));
  } catch {
    // read-only filesystem: keep in memory
  }
}

export const store = {
  inviteUsed: (id: string) => load().usedInvites.includes(id),
  markInviteUsed(id: string) {
    load().usedInvites.push(id);
    save();
  },
  addWallet(w: WalletRecord) {
    load().wallets.push(w);
    save();
  },
  wallet: (account: string) => load().wallets.find((w) => w.account === account),
  walletsOf: (guardian: string) => load().wallets.filter((w) => w.guardian === guardian),
  setName(account: string, address: string, name: string) {
    const w = load().wallets.find((x) => x.account === account);
    if (w) {
      w.names[address] = name;
      save();
    }
  },
  addApproval(a: Approval) {
    load().approvals.push(a);
    save();
  },
  approval: (id: string) => load().approvals.find((a) => a.id === id),
  approvalsOf: (guardian: string) => load().approvals.filter((a) => a.guardian === guardian),
  approvalsFor: (wallet: string) => load().approvals.filter((a) => a.wallet === wallet),
  updateApproval(id: string, patch: Partial<Approval>) {
    const a = load().approvals.find((x) => x.id === id);
    if (a) Object.assign(a, patch);
    save();
  },
  addAlert(a: Alert) {
    load().alerts.push(a);
    save();
  },
  alertsOf: (guardian: string) => load().alerts.filter((a) => a.guardian === guardian),
  ackAlert(id: string) {
    const a = load().alerts.find((x) => x.id === id);
    if (a) a.acknowledged = true;
    save();
  },
};
