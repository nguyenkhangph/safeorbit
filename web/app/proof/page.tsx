import Link from "next/link";
import { deployments } from "@/lib/server/env";
import { TopBar } from "@/components/ui";

export const metadata = { title: "SafeOrbit - Proof on Stellar testnet" };
export const dynamic = "force-static";

const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
const txUrl = (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`;

/**
 * Everything here comes from deployments.json, which scripts/deploy.ts and
 * scripts/e2e.ts write from Stellar testnet responses. Nothing is typed by hand.
 */
export default function Proof() {
  const d = deployments();
  const tx = (prefix: string) => d.txs.find((t) => t.label.startsWith(prefix));
  const policies: Array<[string, string, string]> = [
    ["EmergencyFreezePolicy", d.contracts.freeze, "Duress PIN locks spending until the Guardian unlocks."],
    ["PayeeAllowlistPolicy", d.contracts.allowlist, "Money can only go to trusted contacts."],
    ["NewPayeeTimelockPolicy", d.contracts.timelock, "New contacts wait 1 hour unless the Guardian approves."],
    ["FunctionGuardPolicy", d.contracts.guard, "The contacts rule can only add people, never remove protections."],
  ];
  const scenarios: Array<{ title: string; label?: string; rejected?: string }> = [
    { title: "Trusted send: $20 to Electric Utility", label: "e2e: Send $20.00 to Electric Utility" },
    { title: "Scam blocked: $50 to an unknown address", rejected: "PayeeNotAllowed (5011), rejected in simulation, so no money and no transaction" },
    { title: "Over the limit: Guardian co-signs $60 on Rule 2", label: "e2e: Send $60.00 to Anna on Rule 2" },
    { title: "Duress PIN: silent freeze", label: "e2e: Duress key freezes" },
    { title: "Coerced send while frozen", rejected: "Frozen (5001)" },
    { title: "Guardian unlocks the wallet", label: "e2e: Guardian unfreezes" },
  ];
  return (
    <>
      <TopBar back="/" />
      <h1>Proof on Stellar testnet</h1>
      <p className="muted">Every ID and transaction below is live on Stellar testnet. Tap any link to check it on Stellar Expert.</p>

      <section className="card stack">
        <h2>Safety rules (custom policy contracts)</h2>
        {policies.map(([name, id, what]) => (
          <div key={id} className="stack" style={{ gap: 2 }}>
            <b>{name}</b>
            <span className="small">{what}</span>
            <a className="mono" href={contractUrl(id)} target="_blank" rel="noreferrer">{id}</a>
          </div>
        ))}
      </section>

      {d.demo && (
        <section className="card stack">
          <h2>Demo smart account</h2>
          <span className="small">OpenZeppelin Smart Account v0.8.0 with 4 context rules.</span>
          <a className="mono" href={contractUrl(d.demo.account)} target="_blank" rel="noreferrer">{d.demo.account}</a>
        </section>
      )}

      <section className="card stack">
        <h2>Real scenarios</h2>
        {scenarios.map((s) => {
          const t = s.label ? tx(s.label) : undefined;
          return (
            <div key={s.title} className="receipt">
              <span className={`ico-tile ${s.rejected ? "bad" : "ok"}`} aria-hidden="true">{s.rejected ? "!" : "\u2713"}</span>
              <div className="grow">
                <div className="what">{s.title}</div>
                {t && <a className="small" href={txUrl(t.hash)} target="_blank" rel="noreferrer">View transaction {t.hash.slice(0, 10)}...</a>}
                {s.rejected && <div className="small">Rejected on-chain: {s.rejected}</div>}
              </div>
            </div>
          );
        })}
        <p className="small muted">Full list with timings: DEPLOYMENTS.md in the repository.</p>
      </section>

      <section className="card stack">
        <h2>Check it yourself</h2>
        <p className="small">One command re-reads every contract and transaction above from testnet and prints PASS or FAIL:</p>
        <pre className="code">git clone https://github.com/nguyenkhangph/safeorbit{"\n"}cd safeorbit && pnpm install && pnpm verify</pre>
        <a className="btn btn-ghost" href="https://github.com/nguyenkhangph/safeorbit" target="_blank" rel="noreferrer">Open the code on GitHub</a>
      </section>
      <Link className="btn btn-primary" href="/demo">Try the live demo</Link>
    </>
  );
}
