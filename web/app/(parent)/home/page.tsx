"use client";
import Link from "next/link";
import { usd } from "@safeorbit/core";
import { Spinner, TopBar } from "@/components/ui";
import { explorer } from "@/lib/client/api";
import { useWallet } from "@/lib/client/useWallet";

export default function Home() {
  const { dev, view } = useWallet();
  if (!dev || !view) return <Spinner />;
  const tel = view.guardianPhone ?? dev.guardianPhone;
  return (
    <>
      <TopBar />
      {view.frozen && (
        <div className="banner red" role="status">
          🔒 Your wallet is locked for your safety. {dev.guardianName} can unlock it.
        </div>
      )}
      <div className="card stack center">
        <div className="muted">Hello {dev.parentName}, you have</div>
        <div className="balance">{usd(view.balance)}</div>
        <div className="small muted">USD (USDC)</div>
      </div>
      <div className="big3">
        <Link className="btn btn-primary" href="/send">
          <span className="icon">➤</span> Send
        </Link>
        <Link className="btn btn-ghost" href="/receive">
          <span className="icon">↓</span> Receive
        </Link>
        <a className="btn btn-ghost" href={tel ? `tel:${tel}` : "#"} aria-disabled={!tel}>
          <span className="icon">📞</span> Call {dev.guardianName}
        </a>
      </div>
      {view.approvals.length > 0 && (
        <div className="banner amber small">Waiting for {dev.guardianName}: {view.approvals.map((a) => a.payeeName).join(", ")}</div>
      )}
      <div className="card">
        <div className="row" style={{ marginBottom: 8 }}>
          <h2 className="grow">Recent activity</h2>
          <Link href="/contacts" className="small">Contacts</Link>
        </div>
        {dev.receipts.length === 0 && <div className="muted small">Nothing yet.</div>}
        {dev.receipts.map((r, i) => (
          <div className="receipt" key={i}>
            <div>
              {r.kind === "sent" && `Sent ${usd(r.amount ?? "0")} to ${r.name}`}
              {r.kind === "blocked" && `Blocked: ${usd(r.amount ?? "0")} to ${r.name}`}
              {r.kind === "contact" && r.name}
              {r.kind === "received" && `Received ${usd(r.amount ?? "0")} from ${r.name}`}
              <span className="muted"> at {new Date(r.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</span>
            </div>
            {r.note && <div className="small muted">{r.note}</div>}
            {r.hash && (
              <a className="small" href={explorer(r.hash)} target="_blank" rel="noreferrer">
                Receipt on the public ledger
              </a>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
