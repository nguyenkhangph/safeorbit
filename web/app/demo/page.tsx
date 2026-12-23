"use client";
import "@/lib/client/polyfill";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { calls, makePinRecord, usd, RULE, USDC_UNIT } from "@safeorbit/core";
import { Icon, Orbi, Spinner, TopBar } from "@/components/ui";
import { api, CallFailed, completeCosign, config, explorer, prepareCosign, sendCall } from "@/lib/client/api";
import { createWalletFromInvite } from "@/lib/client/createWallet";
import { device } from "@/lib/client/device";

/*
 * Guided live demo. Everything is real: it creates a Guardian identity and a
 * Parent smart account on Stellar testnet (sponsored), then runs the 4 core
 * scenarios against the deployed policy contracts. The same keys are saved on
 * this browser, so /home and /guardian work afterwards.
 */

const DEMO_LIMIT_USD = 50;
const usdc = (dollars: number) => BigInt(dollars) * USDC_UNIT;

type Status = "idle" | "running" | "ok" | "fail";
interface Line {
  text: string;
  hash?: string;
  code?: number | null;
  good?: boolean;
}
interface Scenario {
  id: string;
  title: string;
  expect: string;
  status: Status;
  lines: Line[];
}

interface Session {
  account: string;
  parentSecret: string;
  duressSecret: string;
  guardianSecret: string;
  electric: { name: string; address: string };
  scammer: string;
}

const SCENARIOS: Array<Omit<Scenario, "status" | "lines">> = [
  { id: "trusted", title: "1. Pay a trusted contact", expect: "Send $20 to Electric Utility. Green light, real transaction." },
  { id: "scam", title: "2. A scammer's QR code", expect: "Send $50 to an unknown address. The allowlist rejects it on-chain (5011)." },
  { id: "cosign", title: "3. Over the daily limit", expect: "Send $70 with $30 left. The limit rejects it (3221), then the Guardian co-signs on Rule 2." },
  { id: "duress", title: "4. Forced to pay (emergency PIN)", expect: "Silent freeze, the coerced payment fails (5001), the Guardian is alerted and unlocks." },
];

export default function Demo() {
  const [session, setSession] = useState<Session | null>(null);
  const [setup, setSetup] = useState<{ status: Status; lines: Line[] }>({ status: "idle", lines: [] });
  const [items, setItems] = useState<Scenario[]>(SCENARIOS.map((s) => ({ ...s, status: "idle", lines: [] })));
  const [hadWallet, setHadWallet] = useState(false);
  const [progressLine, setProgressLine] = useState<string | null>(null);
  const started = useRef(0);
  const [elapsed, setElapsed] = useState<number | null>(null);

  useEffect(() => setHadWallet(Boolean(device.parent() || device.guardian())), []);

  const patch = (id: string, f: (s: Scenario) => Scenario) => setItems((xs) => xs.map((x) => (x.id === id ? f(x) : x)));
  const log = (id: string, l: Line) => patch(id, (s) => ({ ...s, lines: [...s.lines, l] }));
  const setupLog = (l: Line) => setSetup((s) => ({ ...s, lines: [...s.lines, l] }));

  const start = async () => {
    started.current = performance.now();
    setSetup({ status: "running", lines: [] });
    try {
      const c = await config();
      const electric = c.demoContacts.find((x) => x.name === "Electric Utility") ?? c.demoContacts[0];
      if (!electric || !c.demoScammer) throw new Error("Demo contacts are missing on this server.");
      // Guardian identity (sponsored account + USDC trustline).
      const gk = Keypair.random();
      const built = await api<{ xdr?: string }>("/api/onboard", { kind: "guardian-build", publicKey: gk.publicKey() });
      if (built.xdr) {
        const tx = TransactionBuilder.fromXDR(built.xdr, c.networkPassphrase);
        tx.sign(gk);
        await api("/api/onboard", { kind: "guardian-submit", xdr: tx.toXDR() });
      }
      device.setGuardian({ secret: gk.secret(), name: "Anna", funded: true });
      setupLog({ text: "Guardian Anna created", good: true });
      // Signed one-time invite, exactly like the Guardian screen.
      const inv = await api<{ token: string }>(
        "/api/invites",
        {
          guardian: gk.publicKey(),
          guardianKey: Buffer.from(gk.rawPublicKey()).toString("hex"),
          guardianName: "Anna",
          dailyLimitUsd: DEMO_LIMIT_USD,
          contacts: [electric],
        },
        "POST",
        gk.secret(),
      );
      setupLog({ text: `Invite created (daily limit ${usd(usdc(DEMO_LIMIT_USD))})`, good: true });
      // Parent wallet in one transaction.
      const parent = Keypair.random();
      const duress = Keypair.random();
      const w = await createWalletFromInvite({ token: inv.token, parent, duress, parentName: "Mom" }, (p) =>
        setProgressLine(p.done < p.total ? `Network busy: adding safety rules one by one (${p.done} of ${p.total})` : "Checking the wallet"),
      );
      setProgressLine(null);
      device.setParent({
        account: w.account,
        parentSecret: parent.secret(),
        duressSecret: duress.secret(),
        pins: await makePinRecord("1234", "9876"),
        parentName: "Mom",
        guardianName: "Anna",
        guardian: gk.publicKey(),
        dailyLimitUsd: DEMO_LIMIT_USD,
        receipts: [{ at: new Date().toISOString(), kind: "contact", name: "Wallet created", hash: w.createTx }],
      });
      setupLog({
        text: `Mom's smart account deployed with 4 rules${w.mintTx ? " and $450 test money" : ""}${w.mode === "split" ? " (split setup during a fee spike, verified on-chain)" : ""}`,
        hash: w.createTx,
        good: true,
      });
      setSession({ account: w.account, parentSecret: parent.secret(), duressSecret: duress.secret(), guardianSecret: gk.secret(), electric, scammer: c.demoScammer });
      setSetup((s) => ({ ...s, status: "ok" }));
    } catch (e) {
      setProgressLine(null);
      setupLog({ text: e instanceof CallFailed ? `${e.info.title}. ${e.info.detail}` : "Setup did not finish. Please try again.", good: false });
      setSetup((s) => ({ ...s, status: "fail" }));
    }
  };

  /** Expects an on-chain rejection with `code`; any success is a failure of the demo. */
  const expectReject = async (id: string, what: string, code: number, run: () => Promise<unknown>) => {
    try {
      const r = (await run()) as { hash?: string };
      log(id, { text: `${what}: unexpectedly went through`, hash: r?.hash, good: false });
      return false;
    } catch (e) {
      const info = e instanceof CallFailed ? e.info : null;
      const ok = info?.code === code;
      log(id, { text: `${what}: ${ok ? "rejected on-chain" : "failed"} ${info?.name ?? ""} (${info?.code ?? "no code"})`, code: info?.code, good: ok });
      return ok;
    }
  };

  const run = async (id: string) => {
    if (!session) return;
    const s = session;
    patch(id, (x) => ({ ...x, status: "running", lines: [] }));
    let ok = true;
    try {
      const c = await config();
      const parentSign = { account: s.account, ruleId: RULE.DAILY, secrets: [s.parentSecret] };
      const transfer = (to: string, dollars: number) => calls.transfer(c.usdc.sac, s.account, to, usdc(dollars));
      if (id === "trusted") {
        const r = await sendCall(transfer(s.electric.address, 20), parentSign);
        device.addReceipt({ at: new Date().toISOString(), kind: "sent", amount: usdc(20).toString(), name: s.electric.name, hash: r.hash });
        log(id, { text: `Sent $20.00 to ${s.electric.name} (via ${r.via})`, hash: r.hash, good: true });
      }
      if (id === "scam") {
        ok = await expectReject(id, "Send $50.00 to Bank Security Dept.", 5011, () => sendCall(transfer(s.scammer, 50), parentSign));
        if (ok) device.addReceipt({ at: new Date().toISOString(), kind: "blocked", amount: usdc(50).toString(), name: "Bank Security Dept.", note: "PayeeNotAllowed 5011" });
      }
      if (id === "cosign") {
        ok = await expectReject(id, "Send $70.00 alone (only $30 left today)", 3221, () => sendCall(transfer(s.electric.address, 70), parentSign));
        if (ok) {
          const cosign = await prepareCosign(transfer(s.electric.address, 70), s.account, s.parentSecret);
          const a = await api<{ id: string }>(
            "/api/approvals",
            { wallet: s.account, kind: "cosign", payee: s.electric.address, payeeName: s.electric.name, amount: usdc(70).toString(), cosign },
            "POST",
            s.parentSecret,
          );
          log(id, { text: "Mom asked Anna to approve (signed by Mom's key only)", good: true });
          const r = await completeCosign(cosign, s.account, s.guardianSecret);
          await api(`/api/approvals/${a.id}`, { status: "approved", txHash: r.hash }, "PATCH", s.guardianSecret);
          device.addReceiptOnce({ at: new Date().toISOString(), kind: "sent", amount: usdc(70).toString(), name: s.electric.name, hash: r.hash, via: "cosign", note: "Approved by Anna" });
          log(id, { text: "Anna co-signed with 1 tap: $70.00 sent on Rule 2", hash: r.hash, good: true });
        }
      }
      if (id === "duress") {
        const duressPub = Keypair.fromSecret(s.duressSecret).publicKey();
        const f = await sendCall(calls.freeze(c.contracts.freeze, s.account, duressPub), { classic: [s.duressSecret] });
        await api("/api/alerts", { wallet: s.account, attemptedPayee: s.electric.address, attemptedPayeeName: s.electric.name, amount: usdc(40).toString(), freezeTx: f.hash });
        log(id, { text: "Emergency PIN typed: wallet silently frozen, Anna alerted", hash: f.hash, good: true });
        ok = await expectReject(id, "Coerced send $40.00", 5001, () => sendCall(transfer(s.electric.address, 40), parentSign));
        const gPub = Keypair.fromSecret(s.guardianSecret).publicKey();
        const u = await sendCall(calls.unfreeze(c.contracts.freeze, s.account, gPub), { classic: [s.guardianSecret] });
        await api("/api/alerts", { wallet: s.account }, "PATCH", s.guardianSecret);
        log(id, { text: "Anna unlocked the wallet; the alert cleared", hash: u.hash, good: true });
      }
    } catch (e) {
      ok = false;
      log(id, { text: e instanceof CallFailed ? `${e.info.title}: ${e.info.detail}` : String((e as Error).message ?? e), good: false });
    }
    patch(id, (x) => ({ ...x, status: ok ? "ok" : "fail" }));
  };

  const doneCount = items.filter((i) => i.status === "ok").length;
  useEffect(() => {
    if (doneCount === items.length && started.current) setElapsed(Math.round((performance.now() - started.current) / 1000));
  }, [doneCount, items.length]);
  const next = items.find((i) => i.status !== "ok");

  return (
    <>
      <TopBar back="/" />
      <div className="row" style={{ alignItems: "flex-end" }}>
        <h1 className="grow">Live demo</h1>
        <Orbi mood={doneCount === items.length ? "party" : "happy"} className="bob" size={88} />
      </div>
      <p className="muted">
        Real Stellar testnet transactions against the deployed policy contracts. No copy-pasting, no second phone: this browser
        plays both Mom and her Guardian, Anna.
      </p>

      <section className="card stack">
        <h2>Set up Mom and Anna</h2>
        {setup.status === "idle" && (
          <>
            {hadWallet && <p className="small">This replaces the demo wallet saved on this browser.</p>}
            <button className="btn btn-primary" onClick={start}>
              <Icon name="send" /> Start (about 20 seconds)
            </button>
          </>
        )}
        {setup.status === "running" && <Spinner label="Creating real testnet accounts" />}
        {progressLine && <p className="small" aria-live="polite">{progressLine}</p>}
        <Lines lines={setup.lines} />
        {setup.status === "fail" && <button className="btn btn-primary" onClick={start}>Try again</button>}
      </section>

      {items.map((it) => (
        <section key={it.id} className={`card stack ${it.status === "ok" ? "tint-lime" : it.status === "fail" ? "tint-pink" : ""}`}>
          <h2>{it.title}</h2>
          <p className="small">{it.expect}</p>
          <Lines lines={it.lines} />
          {it.status === "running" && <Spinner label="Waiting for Stellar" />}
          {it.status !== "running" && it.status !== "ok" && (
            <button className={`btn ${next?.id === it.id ? "btn-primary" : "btn-ghost"}`} disabled={!session} onClick={() => run(it.id)}>
              {it.status === "fail" ? "Run again" : "Run"}
            </button>
          )}
        </section>
      ))}

      {doneCount === items.length && (
        <div className="card stack center tint-lime">
          <h2>All 4 scenarios passed on-chain{elapsed ? ` in ${elapsed} seconds` : ""}.</h2>
          <div className="stack">
            <Link className="btn btn-primary" href="/home">Open Mom&apos;s wallet</Link>
            <Link className="btn btn-ghost" href="/guardian">Open Anna&apos;s dashboard</Link>
          </div>
        </div>
      )}
      <p className="small muted center" style={{ margin: "0 auto" }}>
        Demo PINs on this browser: 1234 (normal), 9876 (emergency). <Link href="/proof">Proof page</Link>
      </p>
    </>
  );
}

function Lines({ lines }: { lines: Line[] }) {
  if (!lines.length) return null;
  return (
    <ul className="demo-lines">
      {lines.map((l, i) => (
        <li key={i} className={l.good === false ? "bad" : "good"}>
          <span aria-hidden="true">{l.good === false ? "\u2715" : "\u2713"}</span>
          <span className="grow">
            {l.text}
            {l.hash && (
              <>
                {" "}
                <a href={explorer(l.hash)} target="_blank" rel="noreferrer">View transaction</a>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
