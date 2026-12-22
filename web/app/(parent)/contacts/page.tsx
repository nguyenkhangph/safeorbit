"use client";
import Link from "next/link";
import { useState } from "react";
import { calls, isPlainAddress, RULE } from "@safeorbit/core";
import { Avatar, PhotoAvatar, Banner, ErrorBox, Icon, Spinner, StatusText, TopBar, Dock } from "@/components/ui";
import { api, CallFailed, config, explorer, parsePayCode, sendCall, type ApiError } from "@/lib/client/api";
import { device } from "@/lib/client/device";
import { useWallet } from "@/lib/client/useWallet";

export default function Contacts() {
  const { dev, view, refresh } = useWallet(5000);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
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
      await api("/api/approvals", { wallet: dev.account, kind: "fast_track", payee: address.trim(), payeeName: name.trim() }, "POST", dev.parentSecret);
      device.addReceipt({ at: new Date().toISOString(), kind: "contact", name: `Added ${name.trim()} (waiting for ${dev.guardianName})`, hash: r.hash });
      setDone(r.hash);
      setName("");
      setAddress("");
      setCode("");
      refresh();
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Could not add", detail: String(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar back="/home" />
      <h1>Your trusted people</h1>
      <div className="list">
        {view.contacts.map((c) => (
          <div key={c.address} className="contact" style={{ cursor: "default" }}>
            {c.name.startsWith(dev.guardianName) ? <PhotoAvatar who="guardian" /> : <Avatar name={c.name} state={c.status} />}
            <span className="grow stack" style={{ gap: 0 }}>
              <span style={{ fontWeight: 700 }}>{c.name}</span>
              <StatusText state={c.status} />
            </span>
          </div>
        ))}
      </div>
      <section className="card stack">
        <h2>Add someone new</h2>
        <p className="small muted">For your safety, new people wait until {dev.guardianName} approves them.</p>
        <label className="label" htmlFor="cname">Their name</label>
        <input id="cname" className="input" placeholder="Plumber Joe" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="label" htmlFor="ccode">Paste their payment code</label>
        <input
          id="ccode"
          className="input"
          placeholder="safeorbit:pay?to=..."
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            const p = parsePayCode(e.target.value);
            if (p) {
              setAddress(p.address);
              if (p.name && !name.trim()) setName(p.name);
            }
          }}
        />
        <Link className="btn btn-ghost" href="/scan"><Icon name="scan" /> Or scan their QR code</Link>
        <details>
          <summary>Technical details</summary>
          <label className="label" htmlFor="caddr">Payment address</label>
          <input id="caddr" className="input mono" placeholder="G..." value={address} onChange={(e) => setAddress(e.target.value)} />
        </details>
        <ErrorBox error={error} />
        <button className="btn btn-primary" disabled={busy} onClick={add}>
          <Icon name="plus" /> {busy ? "Adding..." : "Add and ask for approval"}
        </button>
        {done && (
          <Banner tone="green" icon="check">
            Added. {dev.guardianName} has been asked to approve.{" "}
            <a href={explorer(done)} target="_blank" rel="noreferrer">Receipt</a>
          </Banner>
        )}
      </section>
      <Dock active="contacts" />
    </>
  );
}
