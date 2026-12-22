"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "./api";
import { device, type ParentDevice } from "./device";

export interface WalletView {
  account: string;
  balance: string;
  frozen: boolean;
  ledger: number;
  guardianName: string;
  guardianPhone?: string;
  parentName?: string;
  contacts: Array<{ address: string; name: string; status: "trusted" | "waiting"; unlockLedger?: number }>;
  approvals: Array<{ id: string; kind: string; payeeName: string; amount?: string }>;
  completed?: Array<{ id: string; payeeName: string; amount?: string; txHash: string; at: string }>;
}

/** Remembers contact names between polls so a new contact never flashes as a placeholder. */
const nameCache = new Map<string, string>();

/** The Parent's device + live wallet state (polled). Redirects home if none. */
export function useWallet(pollMs = 5000) {
  const router = useRouter();
  const [dev, setDev] = useState<ParentDevice | null>(null);
  const [view, setView] = useState<WalletView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const d = device.parent();
    if (!d) return;
    setDev(d);
    try {
      const v = await api<WalletView>(`/api/wallet/${d.account}`);
      v.contacts = v.contacts.map((c) => {
        const name = c.name || nameCache.get(c.address) || "New contact";
        if (c.name) nameCache.set(c.address, c.name);
        return { ...c, name };
      });
      // Payments the Guardian co-signed: add the "Sent" receipt with its real tx hash.
      let added = false;
      for (const c of v.completed ?? []) {
        added =
          device.addReceiptOnce({ at: new Date().toISOString(), kind: "sent", amount: c.amount, name: c.payeeName, hash: c.txHash, via: "cosign", note: `Approved by ${v.guardianName}` }) || added;
      }
      if (added) setDev(device.parent());
      setView(v);
      setError(null);
    } catch (e) {
      setError(String((e as Error).message));
    }
  }, []);

  useEffect(() => {
    if (!device.parent()) {
      router.replace("/");
      return;
    }
    refresh();
    const t = setInterval(refresh, pollMs);
    return () => clearInterval(t);
  }, [refresh, pollMs, router]);

  return { dev, view, error, refresh };
}
