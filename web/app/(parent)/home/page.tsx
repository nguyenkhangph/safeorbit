"use client";
import Link from "next/link";
import { usd } from "@safeorbit/core";
import { Banner, Icon, Orbit, Spinner, TopBar } from "@/components/ui";
import { explorer } from "@/lib/client/api";
import { useWallet } from "@/lib/client/useWallet";

export default function Home() {
  const { dev, view } = useWallet();
  if (!dev || !view) return <Spinner label="Loading your wallet" />;
  const tel = view.guardianPhone ?? dev.guardianPhone;
  return (
    <>
      <TopBar />
      {view.frozen && (
        <Banner tone="red" icon="lock">
          Your wallet is locked for your safety. Only {dev.guardianName} can unlock it.
        </Banner>
      )}
      {view.frozen && (
        <img className="photo banner-photo" src="/img/freeze.webp" width={900} height={900} alt="A closed wallet and a phone resting on the kitchen table." />
      )}
      <Orbit
        locked={view.frozen}
        people={view.contacts.map((c) => ({ name: c.name, state: c.status }))}
        center={
          <>
            <span className="orbit-caption">Hello {dev.parentName}</span>
            <span className="money">{usd(view.balance)}</span>
            <span className="orbit-caption">in US dollars</span>
          </>
        }
      />
      <nav className="actions" aria-label="Wallet actions">
        <Link className="tile primary" href="/send">
          <Icon name="send" size={30} /> Send money
        </Link>
        <Link className="tile secondary" href="/receive">
          <Icon name="receive" size={30} /> Get paid
        </Link>
        {tel ? (
          <a className="tile secondary tile-wide" href={`tel:${tel}`}>
            <Icon name="phone" /> Call {dev.guardianName}
          </a>
        ) : (
          <Link className="tile secondary tile-wide" href="/contacts">
            <Icon name="users" /> My trusted people
          </Link>
        )}
      </nav>
      {view.approvals.length > 0 && (
        <Banner tone="amber" icon="clock">
          Waiting for {dev.guardianName}: {view.approvals.map((a) => a.payeeName).join(", ")}
        </Banner>
      )}
      <section>
        <div className="row" style={{ marginBottom: 4 }}>
          <h2 className="grow">Recent activity</h2>
          {tel && <Link href="/contacts" className="small">Trusted people</Link>}
        </div>
        {dev.receipts.length === 0 && <p className="muted">Nothing yet.</p>}
        <div className="list">
          {dev.receipts.map((r, i) => (
            <div className="receipt" key={i}>
              <span className={`avatar ${r.kind === "blocked" ? "unknown" : ""}`} aria-hidden="true">
                <Icon name={r.kind === "sent" ? "send" : r.kind === "received" ? "receive" : r.kind === "blocked" ? "x" : "check"} size={20} />
              </span>
              <div className="grow">
                <div className="what">
                  {r.kind === "sent" && `Sent ${usd(r.amount ?? "0")} to ${r.name}`}
                  {r.kind === "blocked" && `Stopped ${usd(r.amount ?? "0")} to ${r.name}`}
                  {r.kind === "contact" && r.name}
                  {r.kind === "received" && `Received ${usd(r.amount ?? "0")} from ${r.name}`}
                </div>
                <div className="small muted">
                  {new Date(r.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  {r.note ? `. ${r.note}` : ""}
                </div>
                {r.hash && (
                  <a className="small" href={explorer(r.hash)} target="_blank" rel="noreferrer">
                    Receipt on the public ledger
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
