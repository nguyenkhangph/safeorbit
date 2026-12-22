"use client";
/**
 * Everything stored on the device. Keys never leave it. Stored in
 * localStorage (see README "Real vs Mock": a Passkey / secure enclave is the
 * production target; this hackathon build uses browser-stored Ed25519 keys).
 */
import type { PinRecord } from "@safeorbit/core";

export interface Receipt {
  at: string;
  kind: "sent" | "received" | "blocked" | "contact";
  amount?: string;
  name: string;
  hash?: string;
  note?: string;
  /** "cosign": approved by the Guardian on Rule 2, does not use the solo daily limit. */
  via?: "cosign";
}

export interface ParentDevice {
  account: string;
  parentSecret: string;
  duressSecret: string;
  pins: PinRecord;
  parentName: string;
  guardianName: string;
  guardianPhone?: string;
  guardian: string;
  /** Daily limit set by the Guardian at invite time (USD). Enforced on-chain by OZ spending_limit. */
  dailyLimitUsd?: number;
  receipts: Receipt[];
}

export interface GuardianDevice {
  secret: string;
  name: string;
  phone?: string;
  funded: boolean;
}

const K = { parent: "safeorbit.parent", guardian: "safeorbit.guardian", senior: "safeorbit.senior" };

function get<T>(k: string): T | null {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function set(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* private mode */
  }
}

export const device = {
  parent: () => get<ParentDevice>(K.parent),
  setParent: (p: ParentDevice) => set(K.parent, p),
  addReceipt(r: Receipt) {
    const p = get<ParentDevice>(K.parent);
    if (!p) return;
    p.receipts = [r, ...p.receipts].slice(0, 50);
    set(K.parent, p);
  },
  /** Adds a receipt once per transaction hash. */
  addReceiptOnce(r: Receipt) {
    const p = get<ParentDevice>(K.parent);
    if (!p || (r.hash && p.receipts.some((x) => x.hash === r.hash))) return false;
    p.receipts = [r, ...p.receipts].slice(0, 50);
    set(K.parent, p);
    return true;
  },
  guardian: () => get<GuardianDevice>(K.guardian),
  setGuardian: (g: GuardianDevice) => set(K.guardian, g),
  senior: () => get<boolean>(K.senior) ?? true,
  setSenior: (on: boolean) => set(K.senior, on),
  forget(which: "parent" | "guardian") {
    try {
      localStorage.removeItem(K[which]);
    } catch {
      /* ignore */
    }
  },
};
