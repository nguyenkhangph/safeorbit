"use client";
import Link from "next/link";
import { useState } from "react";
import { calls, isPlainAddress, RULE } from "@safeorbit/core";
import { ErrorBox, Light, Spinner, TopBar } from "@/components/ui";
import { api, CallFailed, config, explorer, sendCall, type ApiError } from "@/lib/client/api";
import { device } from "@/lib/client/device";
import { useWallet } from "@/lib/client/useWallet";

export default function Contacts() {
  const { dev, view, refresh } = useWallet(5000);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!dev || !view) return <Spinner />;

  const add = async () => {
    setError(null);
    if (!name.trim() || !isPlainAddress(address.trim())) {
      setError({ code: null, title: "Check the details", detail: "Enter a name and a valid address (starts with G)." });
      return;
    }
    setBusy(true);
    try {
      const c = await config();
      // Rule 3 `contacts`: the Parent may ONLY call request_payee. The new
      // contact cools down until the Guardian approves (fast_track).
      const r = await sendCall(calls.requestPayee(c.contracts.allowlist, dev.account, address.trim()), { account: dev.account, ruleId: RULE.CONTACTS, secrets: [dev.parentSecret] });
      await api("/api/approvals", { wallet: dev.account, kind: "fast_track", payee: address.trim(), payeeName: name.trim() });
      device.addReceipt({ at: new Date().toISOString(), kind: "contact", name: `Added ${name.trim()} (waiting for ${dev.guardianName})`, hash: r.hash });
      setDone(r.hash);
      setName("");
      setAddress("");
      refresh();
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Could not add", detail: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar right={<Link href="/home" className="toggle">Back</Link>} />
      <h1>Trusted contacts</h1>
      {view.contacts.map((c) => (
        <div key={c.address} className="contact">
          <Light color={c.status === "trusted" ? "green" : "amber"} />
          <span className="grow">{c.name}</span>
          {c.status === "waiting" && <span className="pill">Waiting</span>}
        </div>
      ))}
      <div className="card stack">
        <h2>Add a new contact</h2>
        <input className="input" placeholder="Name, e.g. Plumber Joe" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input mono" placeholder="Their address (G...)" value={address} onChange={(e) => setAddress(e.target.value)} />
        <ErrorBox error={error} />
        <button className="btn btn-primary" disabled={busy} onClick={add}>
          {busy ? "Adding..." : "Add contact"}
        </button>
        <p className="small muted">For your safety, new contacts wait until {dev.guardianName} approves them.</p>
        {done && (
          <div className="banner green small">
            Added. {dev.guardianName} has been asked to approve.{" "}
            <a href={explorer(done)} target="_blank" rel="noreferrer">Receipt</a>
          </div>
        )}
      </div>
    </>
  );
}
