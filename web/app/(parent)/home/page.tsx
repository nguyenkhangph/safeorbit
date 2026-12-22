"use client";
import Link from "next/link";
import { usd, USDC_UNIT } from "@safeorbit/core";
import { Banner, Dock, Icon, Orbi, PhotoAvatar, Spinner, TopBar } from "@/components/ui";
import { explorer } from "@/lib/client/api";
import { useWallet } from "@/lib/client/useWallet";

const DAY_MS = 24 * 3600 * 1000;

export default function Home() {
  const { dev, view } = useWallet();
  if (!dev || !view) return <Spinner label="Loading your wallet" />;
  const tel = view.guardianPhone ?? dev.guardianPhone;

  // The limit itself is enforced on-chain (OZ spending_limit, rolling ~24h window).
  // This meter is a local estimate from this phone's own receipts.
  const limit = dev.dailyLimitUsd ? BigInt(Math.round(dev.dailyLimitUsd * 100)) * (USDC_UNIT / 100n) : null;
  const spent = dev.receipts
    .filter((r) => r.kind === "sent" && r.via !== "cosign" && Date.now() - new Date(r.at).getTime() < DAY_MS)
    .reduce((a, r) => a + BigInt(r.amount ?? "0"), 0n);
  const left = limit !== null ? (limit > spent ? limit - spent : 0n) : null;
  const pct = limit ? Number((left! * 100n) / limit) : 0;

  return (
    <>
      <TopBar />
      <div className="home-hero">
        <h1>Hello {dev.parentName}</h1>
        <PhotoAvatar who="parent" size="lg" />
      </div>
      <div className="balance-card">
        <Orbi mood={view.frozen ? "sleep" : "happy"} className="bob" size={120} />
        <span className="label-top">Your money</span>
        <span className="money">{usd(view.balance)}</span>
        {view.frozen ? (
          <span className="chip bad" style={{ justifySelf: "start" }}><Icon name="lock" size={16} /> Locked for your safety</span>
        ) : left !== null && limit !== null ? (
          <>
            <span className="small">
              <b>{usd(left)}</b> of {usd(limit)} left for 24 hours
            </span>
            <div className="meter" role="img" aria-label={`${pct}% of today's limit left`}><span style={{ width: `${pct}%` }} /></div>
            <span className="small muted">{dev.guardianName}&apos;s approvals don&apos;t use it.</span>
          </>
        ) : (
          <span className="small muted">in US dollars</span>
        )}
      </div>
      {view.frozen && (
        <Banner tone="red" icon="lock">
          Your wallet is locked for your safety. Only {dev.guardianName} can unlock it.
        </Banner>
      )}
      <nav className="actions compact" aria-label="Wallet actions">
        <Link className="tile primary" href="/send">
          <Icon name="send" size={30} /> Send money
        </Link>
        <Link className="tile secondary" href="/receive">
          <Icon name="receive" size={30} /> Receive
        </Link>
      </nav>
      <div className="guardian-row">
        <PhotoAvatar who="guardian" />
        <div className="grow">
          <div className="small muted">Your Guardian</div>
          <div style={{ fontWeight: 700, fontSize: "1.1em" }}>{dev.guardianName}</div>
        </div>
        {tel ? (
          <a className="btn btn-ghost" href={`tel:${tel}`}><Icon name="phone" size={20} /> Call</a>
        ) : (
          <Link className="btn btn-ghost" href="/contacts"><Icon name="users" size={20} /> People</Link>
        )}
      </div>
      {view.approvals.length > 0 && (
        <Banner tone="amber" icon="clock">
          Waiting for {dev.guardianName}: {view.approvals.map((a) => a.payeeName).join(", ")}
        </Banner>
      )}
      <section>
        <div className="row" style={{ marginBottom: 4 }}>
          <h2 className="grow">Recent</h2>
          <Link href="/contacts" className="small">Trusted people</Link>
        </div>
        {dev.receipts.length === 0 && <p className="muted">Nothing yet.</p>}
        <div className="list">
          {dev.receipts.map((r, i) => (
            <div className={`receipt ${r.kind === "blocked" ? "bad" : ""}`} key={i}>
              <span className={`ico-tile ${r.kind === "blocked" ? "bad" : r.kind === "received" ? "ok" : ""}`} aria-hidden="true">
                <Icon name={r.kind === "sent" ? "send" : r.kind === "received" ? "receive" : r.kind === "blocked" ? "shield" : "check"} size={20} />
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
                </div>
                {r.via === "cosign" && <div className="small muted">{r.note}</div>}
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
      <p className="small muted center" style={{ margin: "0 auto" }}>Changed phones? Ask {dev.guardianName} for a new invite link.</p>
      <Dock active="home" />
    </>
  );
}
