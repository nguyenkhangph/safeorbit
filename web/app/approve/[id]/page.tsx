"use client";
import "@/lib/client/polyfill";
import Link from "next/link";
import { use, useEffect, useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, usd } from "@safeorbit/core";
import { Avatar, ErrorBox, Icon, Spinner, TopBar } from "@/components/ui";
import { api, CallFailed, completeCosign, config, explorer, sendCall, type ApiError } from "@/lib/client/api";
import { device } from "@/lib/client/device";

interface Approval {
  id: string;
  wallet: string;
  guardian: string;
  kind: "fast_track" | "cosign";
  payee: string;
  payeeName: string;
  amount?: string;
  cosign?: { func: string; entry: string; validUntil: number; parentSig: string; parentKey: string };
  status: string;
  txHash?: string;
  parentName: string;
}

/** 1-tap Guardian approval link. */
export default function Approve({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [a, setA] = useState<Approval | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [g, setG] = useState<ReturnType<typeof device.guardian>>(null);

  useEffect(() => {
    const me = device.guardian();
    setG(me);
    // Signed by the Guardian's key when this is their phone: only then does the
    // server include the co-sign payload.
    api<Approval>(`/api/approvals/${id}`, undefined, "GET", me?.secret)
      .then(setA)
      .catch((e) => setError(e instanceof CallFailed ? e.info : { code: null, title: "Request not found", detail: "" }));
  }, [id]);

  if (error && !a) return (<><TopBar /><ErrorBox error={error} /></>);
  if (!a) return <Spinner />;
  const mine = g && Keypair.fromSecret(g.secret).publicKey() === a.guardian;

  const approve = async () => {
    if (!g) return;
    setBusy(true);
    setError(null);
    try {
      const c = await config();
      const r =
        a.kind === "fast_track"
          ? await sendCall(calls.fastTrack(c.contracts.timelock, a.wallet, a.payee), { classic: [g.secret] })
          : await completeCosign(a.cosign!, a.wallet, g.secret);
      await api(`/api/approvals/${a.id}`, { status: "approved", txHash: r.hash }, "PATCH", g.secret);
      setHash(r.hash);
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Approval not sent", detail: "Nothing changed. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    if (!g) return;
    setBusy(true);
    try {
      const c = await config();
      if (a.kind === "fast_track") await sendCall(calls.cancel(c.contracts.timelock, a.wallet, a.payee), { classic: [g.secret] });
      await api(`/api/approvals/${a.id}`, { status: "rejected" }, "PATCH", g.secret);
      setHash("rejected");
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Could not decline", detail: "Nothing changed. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <TopBar />
      <div className="card stack">
        <img className="photo banner-photo" src="/img/cosign.webp" width={900} height={900} alt="An older hand and a younger hand rest on the same phone." />
        <h1>{a.kind === "fast_track" ? `${a.parentName} added a new contact` : `${a.parentName} wants to send ${usd(a.amount ?? "0")}`}</h1>
        <div className="contact-card wait row">
          <Avatar name={a.payeeName} state="waiting" />
          <div className="grow">
            <div className="small muted">{a.kind === "fast_track" ? "New contact" : "Payment to"}</div>
            <div style={{ fontWeight: 700, fontSize: "1.1em" }}>{a.payeeName}</div>
          </div>
          <span className="chip wait"><Icon name="clock" size={14} /> Waiting</span>
        </div>
        <details>
          <summary>Technical details</summary>
          <div className="mono">{a.payee}</div>
        </details>
        {!g && <div className="banner amber small">Open this link on the Guardian&apos;s phone.</div>}
        {g && !mine && <div className="banner red small">This request is for a different Guardian.</div>}
        <ErrorBox error={error} />
        {a.status !== "pending" || hash ? (
          <div className="banner green">
            {hash === "rejected" || a.status === "rejected" ? "Rejected." : "Approved."}{" "}
            {(hash && hash !== "rejected") || a.txHash ? (
              <a href={explorer((hash !== "rejected" && hash) || a.txHash!)} target="_blank" rel="noreferrer">View on explorer</a>
            ) : null}
          </div>
        ) : (
          <>
            <button className="btn btn-primary" disabled={!mine || busy} onClick={approve}>
              <Icon name="check" /> {busy ? "Approving..." : "Approve now"}
            </button>
            <button className="btn btn-ghost" style={{ color: "var(--alarm)" }} disabled={!mine || busy} onClick={reject}>
              <Icon name="x" /> Decline
            </button>
            <p className="small muted center" style={{ margin: "0 auto" }}>Only approve people {a.parentName} told you about.</p>
          </>
        )}
        <Link href="/guardian" className="small">Guardian dashboard</Link>
      </div>
    </>
  );
}
