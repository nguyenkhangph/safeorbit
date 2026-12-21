"use client";
import "@/lib/client/polyfill";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { calls, encodeInvite, shortAddress, usd, type Invite } from "@safeorbit/core";
import { ErrorBox, Icon, Spinner, TopBar, PhotoAvatar } from "@/components/ui";
import { api, CallFailed, config, explorer, sendCall, type ApiError } from "@/lib/client/api";
import { device, type GuardianDevice } from "@/lib/client/device";

interface WalletSummary {
  account: string;
  balance: string;
  frozen: boolean;
  parentName?: string;
  contacts: Array<{ address: string; name: string; status: string }>;
}
interface Approval {
  id: string;
  wallet: string;
  kind: "fast_track" | "cosign";
  payeeName: string;
  amount?: string;
  status: string;
}
interface Alert {
  id: string;
  wallet: string;
  attemptedPayee: string;
  attemptedPayeeName?: string;
  amount?: string;
  freezeTx: string;
  createdAt: string;
  acknowledged?: boolean;
}

export default function GuardianPage() {
  const [g, setG] = useState<GuardianDevice | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setG(device.guardian());
    setReady(true);
  }, []);
  if (!ready) return <Spinner />;
  return (
    <>
      <TopBar />
      {g ? <Dashboard g={g} /> : <Setup onDone={setG} />}
    </>
  );
}

function Setup({ onDone }: { onDone: (g: GuardianDevice) => void }) {
  const [name, setName] = useState("Anna");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = await config();
      const kp = Keypair.random();
      const built = await api<{ xdr?: string; existed?: boolean }>("/api/onboard", { kind: "guardian-build", publicKey: kp.publicKey() });
      if (built.xdr) {
        const tx = TransactionBuilder.fromXDR(built.xdr, c.networkPassphrase);
        tx.sign(kp);
        await api("/api/onboard", { kind: "guardian-submit", xdr: tx.toXDR() });
      }
      const dev = { secret: kp.secret(), name: name.trim() || "Guardian", phone: phone.trim() || undefined, funded: true };
      device.setGuardian(dev);
      onDone(dev);
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Could not set up", detail: String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card stack">
      <h1>Become a Guardian</h1>
      <p className="muted">
        You will approve new contacts and large payments with one tap, and you are the only one who can unlock the wallet
        after an emergency lock.
      </p>
      <label className="label" htmlFor="gname">Your first name</label>
      <input id="gname" className="input" value={name} onChange={(e) => setName(e.target.value)} />
      <label className="label" htmlFor="gphone">Your phone (for the "Call Guardian" button)</label>
      <input id="gphone" className="input" inputMode="tel" placeholder="+1 555 0100" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <ErrorBox error={error} />
      <button className="btn btn-primary" disabled={busy} onClick={create}>
        {busy ? "Setting up..." : "Continue"}
      </button>
      <p className="small muted">No seed phrase and no fees: SafeOrbit sponsors network costs on testnet.</p>
    </div>
  );
}

function Dashboard({ g }: { g: GuardianDevice }) {
  const me = useMemo(() => Keypair.fromSecret(g.secret), [g.secret]);
  const [wallets, setWallets] = useState<WalletSummary[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [last, setLast] = useState<{ label: string; hash: string } | null>(null);

  const refresh = useCallback(async () => {
    const [ap, al, mine] = await Promise.all([
      api<Approval[]>(`/api/approvals?guardian=${me.publicKey()}`),
      api<Alert[]>(`/api/alerts?guardian=${me.publicKey()}`),
      api<string[]>(`/api/wallets?guardian=${me.publicKey()}`),
    ]);
    setApprovals(ap.filter((a) => a.status === "pending"));
    setAlerts(al.filter((a) => !a.acknowledged));
    const ids = [...new Set([...mine, ...ap.map((a) => a.wallet), ...al.map((a) => a.wallet)])];
    const ws = await Promise.all(ids.map((id) => api<WalletSummary>(`/api/wallet/${id}`).catch(() => null)));
    setWallets(ws.filter(Boolean) as WalletSummary[]);
  }, [me]);

  useEffect(() => {
    refresh().catch(() => {});
    const t = setInterval(() => refresh().catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [refresh]);

  const act = async (label: string, wallet: string, kind: "freeze" | "unfreeze") => {
    setBusy(`${kind}:${wallet}`);
    setError(null);
    try {
      const c = await config();
      const call = kind === "freeze" ? calls.freeze(c.contracts.freeze, wallet, me.publicKey()) : calls.unfreeze(c.contracts.freeze, wallet, me.publicKey());
      const r = await sendCall(call, { classic: [g.secret] });
      setLast({ label, hash: r.hash });
      await refresh();
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Failed", detail: String(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {alerts.map((a) => (
        <div key={a.id} className="alarm" role="alert">
          <div className="row" style={{ fontWeight: 700, fontSize: "1.1em" }}>
            <Icon name="alert" size={28} /> Possible coercion. The wallet was locked with the emergency PIN.
          </div>
          <div>
            Someone tried to send {a.amount ? usd(a.amount) : "money"} to {a.attemptedPayeeName ?? "an unknown person"} at{" "}
            <span className="mono">{a.attemptedPayee}</span>. No money moved. Call them now.
          </div>
          <a className="small" href={explorer(a.freezeTx)} target="_blank" rel="noreferrer">
            On-chain freeze: {a.freezeTx.slice(0, 12)}...
          </a>
          <button className="btn btn-ghost" onClick={() => api("/api/alerts", { id: a.id }, "PATCH").then(refresh)}>
            I am handling it
          </button>
        </div>
      ))}

      <div className="card stack">
        <div className="guardian-strip">
          <PhotoAvatar who="guardian" size="lg" />
          <div className="grow">
            <h1>Hi {g.name}</h1>
            <p className="muted small">Guardian ID {shortAddress(me.publicKey())}</p>
          </div>
        </div>
      </div>

      {approvals.length === 0 && alerts.length === 0 && wallets.length > 0 && (
        <div className="card all-clear">
          <img className="photo" src="/img/empty.webp" width={1200} height={900} alt="A phone resting on a sunny kitchen table next to a cup of tea." loading="lazy" />
          <h2>All clear</h2>
          <p className="muted small">No payments or new contacts are waiting for you.</p>
        </div>
      )}

      {approvals.length > 0 && (
        <div className="waiting-card">
          <h2 className="row" style={{ gap: 8 }}><Icon name="clock" /> Waiting for you</h2>
          {approvals.map((a) => (
            <div key={a.id} className="item">
              <span className="grow">
                <span className="small muted" style={{ display: "block" }}>{a.kind === "fast_track" ? "Approve new contact" : `Approve ${a.amount ? usd(a.amount) : ""} payment to`}</span>
                <span style={{ fontWeight: 700 }}>{a.payeeName}</span>
              </span>
              <Link className="btn btn-primary" href={`/approve/${a.id}`}>Review</Link>
            </div>
          ))}
        </div>
      )}

      {wallets.map((w) => (
        <div key={w.account} className="card stack">
          <div className="row">
            <PhotoAvatar who="parent" />
            <h2 className="grow">{w.parentName ?? "Parent"}&apos;s wallet</h2>
            <span className={`chip ${w.frozen ? "bad" : "ok"}`}>{w.frozen ? <><Icon name="lock" size={14} /> Locked</> : "Active"}</span>
          </div>
          <div className="money" style={{ fontSize: "2.2em" }}>{usd(w.balance)}</div>
          <div className="small muted">{w.contacts.length} trusted contacts</div>
          {w.frozen ? (
            <button className="btn btn-green" disabled={!!busy} onClick={() => act("Unlocked the wallet", w.account, "unfreeze")}>
              {busy === `unfreeze:${w.account}` ? "Unlocking..." : "Unlock wallet (only you can)"}
            </button>
          ) : (
            <button className="btn btn-danger-outline" disabled={!!busy} onClick={() => act("Locked the wallet", w.account, "freeze")}>
              <Icon name="lock" />
              {busy === `freeze:${w.account}` ? "Locking..." : "Emergency lock"}
            </button>
          )}
        </div>
      ))}

      <ErrorBox error={error} />
      {last && (
        <div className="banner green">
          <Icon name="check" />
          {last.label}.{" "}
          <a href={explorer(last.hash)} target="_blank" rel="noreferrer">
            View on explorer
          </a>
        </div>
      )}

      <InviteForm g={g} me={me} />
    </>
  );
}

function InviteForm({ g, me }: { g: GuardianDevice; me: Keypair }) {
  const [limit, setLimit] = useState("80");
  const [contacts, setContacts] = useState<Array<{ name: string; address: string }>>([]);
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    config()
      .then((c) => setContacts(c.demoContacts.length ? c.demoContacts : [{ name: "Electric Utility", address: "" }]))
      .catch(() => {});
  }, []);
  const make = () => {
    const inv: Invite = {
      v: 1,
      id: crypto.randomUUID(),
      guardianName: g.name,
      guardianPhone: g.phone,
      guardian: me.publicKey(),
      guardianKey: Buffer.from(me.rawPublicKey()).toString("hex"),
      dailyLimitUsd: Math.max(1, Number(limit) || 80),
      contacts: contacts.filter((c) => c.name.trim() && c.address.trim()),
      expiresAt: Math.floor(Date.now() / 1000) + 48 * 3600,
    };
    setLink(`${location.origin}/invite/${encodeInvite(inv)}`);
  };
  const text = link ? `I set up a safe wallet for you. Open this link on your phone: ${link}` : "";
  return (
    <div className="card stack">
      <h2>Invite a parent</h2>
      <label className="label" htmlFor="limit">Daily spending limit (USD)</label>
      <input id="limit" className="input" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} />
      <div className="label">Trusted contacts (you are added automatically)</div>
      {contacts.map((c, i) => (
        <div key={i} className="stack" style={{ gap: 6 }}>
          <input className="input" placeholder="Name, e.g. Electric Utility" value={c.name} onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <input className="input mono" placeholder="Stellar address (G...)" value={c.address} onChange={(e) => setContacts(contacts.map((x, j) => (j === i ? { ...x, address: e.target.value.trim() } : x)))} />
        </div>
      ))}
      <button className="btn btn-ghost" onClick={() => setContacts([...contacts, { name: "", address: "" }])}>
        <Icon name="plus" /> Add a contact
      </button>
      <button className="btn btn-primary" onClick={make}>
        Create invite link
      </button>
      {link && (
        <div className="stack">
          <div className="mono small">{link.slice(0, 80)}...</div>
          <div className="small muted">One-time link, expires in 48 hours. It contains no secrets.</div>
          <button className="btn btn-ghost" onClick={() => navigator.clipboard?.writeText(link)}>
            Copy link
          </button>
          <div className="row">
            <a className="btn btn-ghost" href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Your SafeOrbit wallet")}`} target="_blank" rel="noreferrer">Telegram</a>
            <a className="btn btn-ghost" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">WhatsApp</a>
            <a className="btn btn-ghost" href={`sms:?&body=${encodeURIComponent(text)}`}>SMS</a>
          </div>
        </div>
      )}
    </div>
  );
}
