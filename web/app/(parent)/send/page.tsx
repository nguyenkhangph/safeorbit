"use client";
import "@/lib/client/polyfill";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, checkPin, parseUsd, usd, RULE, USDC_UNIT } from "@safeorbit/core";
import { Avatar, Banner, Dock, ErrorBox, Icon, Orbi, PhotoAvatar, PinPad, Spinner, StatusText, TopBar } from "@/components/ui";
import { api, CallFailed, config, explorer, prepareCosign, sendCall, type ApiError } from "@/lib/client/api";
import { device } from "@/lib/client/device";
import { useWallet } from "@/lib/client/useWallet";

type Step = "pick" | "amount" | "confirm" | "pin" | "sending" | "done" | "fake" | "cosign" | "stopped";

export default function SendPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Send />
    </Suspense>
  );
}

function Send() {
  const { dev, view, refresh } = useWallet(8000);
  const q = useSearchParams();
  const router = useRouter();
  const [to, setTo] = useState<{ address: string; name: string; light: "green" | "amber" | "red" } | null>(null);
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<Step>("pick");
  const [error, setError] = useState<ApiError | null>(null);
  const [hash, setHash] = useState<string | null>(null);

  // Arrived from the QR scanner with a payee (possibly unknown).
  useEffect(() => {
    const a = q.get("to");
    if (a && !to) {
      setTo({ address: a, name: q.get("name") ?? "Unknown person", light: (q.get("light") as "green" | "amber" | "red") ?? "red" });
      setStep("amount");
    }
  }, [q, to]);

  const send = useCallback(
    async (pin: string) => {
      if (!dev || !to) return;
      const which = await checkPin(dev.pins, pin);
      if (which === "wrong") {
        setError({ code: null, title: "Wrong PIN", detail: "Please try again." });
        return;
      }
      const units = parseUsd(amount);
      const c = await config();
      if (which === "duress") {
        // Show a convincing "processing" screen. Send NOTHING. Silently freeze
        // Rules 1 and 2 with the freeze-only duress key and alert the Guardian.
        setStep("fake");
        const duress = Keypair.fromSecret(dev.duressSecret);
        try {
          const r = await sendCall(calls.freeze(c.contracts.freeze, dev.account, duress.publicKey()), { classic: [dev.duressSecret] });
          await api("/api/alerts", { wallet: dev.account, attemptedPayee: to.address, attemptedPayeeName: to.name, amount: units.toString(), freezeTx: r.hash });
        } catch {
          /* stay on the fake screen no matter what */
        }
        return;
      }
      setStep("sending");
      setError(null);
      try {
        const r = await sendCall(calls.transfer(c.usdc.sac, dev.account, to.address, units), { account: dev.account, ruleId: RULE.DAILY, secrets: [dev.parentSecret] });
        device.addReceipt({ at: new Date().toISOString(), kind: "sent", amount: units.toString(), name: to.name, hash: r.hash });
        setHash(r.hash);
        setStep("done");
        refresh();
      } catch (e) {
        const info = e instanceof CallFailed ? e.info : { code: null, title: "Payment not sent", detail: "Your money did not move. Please try again." };
        if (info.code === 3221 && to.light === "green") {
          // Over the daily limit: offer the Guardian co-sign path (Rule 2).
          setError(info);
          setStep("cosign");
          return;
        }
        if (info.code) device.addReceipt({ at: new Date().toISOString(), kind: "blocked", amount: units.toString(), name: to.name, note: `${info.title} (${info.name} ${info.code})` });
        setError(info);
        setStep(to.light === "red" ? "stopped" : "amount");
      }
    },
    [dev, to, amount, refresh],
  );

  const askCosign = async () => {
    if (!dev || !to) return;
    setStep("sending");
    try {
      const c = await config();
      const units = parseUsd(amount);
      const cosign = await prepareCosign(calls.transfer(c.usdc.sac, dev.account, to.address, units), dev.account, dev.parentSecret);
      await api("/api/approvals", { wallet: dev.account, kind: "cosign", payee: to.address, payeeName: to.name, amount: units.toString(), cosign }, "POST", dev.parentSecret);
      device.addReceipt({ at: new Date().toISOString(), kind: "contact", name: `Asked ${dev.guardianName} to approve ${usd(units)} to ${to.name}` });
      router.replace("/home");
    } catch (e) {
      setError(e instanceof CallFailed ? e.info : { code: null, title: "Could not ask", detail: String(e) });
      setStep("amount");
    }
  };

  if (!dev || !view) return <Spinner />;

  if (step === "fake") {
    return (
      <div className="stack center" style={{ marginTop: 120 }}>
        <Spinner label="Processing" />
        <h2>Processing transaction...</h2>
        <p className="muted small">Please wait. This can take a few minutes.</p>
      </div>
    );
  }

  const tel = view.guardianPhone ?? dev.guardianPhone;
  const pickContact = (c: { address: string; name: string; status: "trusted" | "waiting" }) => {
    setTo({ address: c.address, name: c.name, light: c.status === "trusted" ? "green" : "amber" });
    setStep("amount");
  };
  const recentNames = [...new Set(dev.receipts.filter((r) => r.kind === "sent").map((r) => r.name))];
  const recent = recentNames
    .map((n) => view.contacts.find((c) => c.name === n && c.status === "trusted"))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .slice(0, 4);
  const limit = dev.dailyLimitUsd ? BigInt(Math.round(dev.dailyLimitUsd * 100)) * (USDC_UNIT / 100n) : null;
  const spent24 = dev.receipts
    .filter((r) => r.kind === "sent" && r.via !== "cosign" && Date.now() - new Date(r.at).getTime() < 24 * 3600 * 1000)
    .reduce((a, r) => a + BigInt(r.amount ?? "0"), 0n);
  const leftToday = limit !== null ? (limit > spent24 ? limit - spent24 : 0n) : null;
  const units = (() => {
    try {
      return parseUsd(amount);
    } catch {
      return null;
    }
  })();
  const overLimit = leftToday !== null && units !== null && units > leftToday;

  const state = (l: "green" | "amber" | "red") => (l === "green" ? "trusted" : l === "amber" ? "waiting" : "unknown") as "trusted" | "waiting" | "unknown";

  return (
    <>
      <TopBar back={step === "pick" ? "/home" : undefined} />
      {step === "pick" && (
        <>
          <h1>Who are you paying?</h1>
          {recent.length > 0 && (
            <section>
              <h2 className="section-title">Recent</h2>
              <div className="recent-row">
                {recent.map((c) => (
                  <button key={c.address} onClick={() => pickContact(c)}>
                    {c.name.startsWith(dev.guardianName) ? <PhotoAvatar who="guardian" /> : <Avatar name={c.name} state="trusted" />}
                    {c.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          <section className="stack" style={{ gap: 8 }}>
            <h2 className="section-title">Trusted contacts</h2>
            {view.contacts.map((c) => (
              <button key={c.address} className={`contact contact-card ${c.status === "waiting" ? "wait" : ""}`} onClick={() => pickContact(c)}>
                {c.name.startsWith(dev.guardianName) ? <PhotoAvatar who="guardian" /> : <Avatar name={c.name} state={c.status} />}
                <span className="grow stack" style={{ gap: 2 }}>
                  <span style={{ fontWeight: 700 }}>{c.name}</span>
                  {c.status === "waiting" && <span className="small" style={{ color: "var(--amber)" }}>Waiting for {dev.guardianName}</span>}
                </span>
                {c.status === "trusted" ? (
                  <span className="chip ok"><Icon name="check" size={14} /> Trusted</span>
                ) : (
                  <span className="chip wait"><Icon name="clock" size={14} /> Waiting</span>
                )}
                <Icon name="chevron" className="chev" />
              </button>
            ))}
          </section>
          <div className="stack">
            <Link href="/scan" className="btn btn-ghost">
              <Icon name="scan" /> Scan a QR code
            </Link>
            <Link href="/contacts" className="btn btn-ghost">
              <Icon name="plus" /> Add someone new
            </Link>
          </div>
        </>
      )}
      {step === "stopped" && to && (
        <>
          <div className="stop-card" role="alert">
            <Orbi mood="stop" size={150} />
            <h1>Stop. This is not someone you trust.</h1>
          </div>
          <div className="center stack" style={{ gap: 4 }}>
            <h2>{to.name} is not on your list.</h2>
            <p className="muted" style={{ margin: "0 auto" }}>No money left your wallet.</p>
          </div>
          <ErrorBox error={error} />
          <div className="stack">
            {tel ? (
              <a className="btn btn-primary" href={`tel:${tel}`}><Icon name="phone" /> Call {dev.guardianName}</a>
            ) : (
              <Link className="btn btn-primary" href="/home"><Icon name="home" /> Back to my wallet</Link>
            )}
            <button className="btn btn-ghost" onClick={() => { setStep("pick"); setError(null); setTo(null); setAmount(""); }}>
              Choose someone else
            </button>
          </div>
        </>
      )}
      {step === "confirm" && to && (
        <>
          <h1 style={{ fontSize: "1.3em" }}>Confirm payment</h1>
          <div className="card stack" style={{ gap: 14 }}>
            <div className="row">
              {to.name.startsWith(dev.guardianName) ? <PhotoAvatar who="guardian" /> : <Avatar name={to.name} state="trusted" />}
              <div className="grow">
                <div style={{ fontWeight: 700, fontSize: "1.15em", lineHeight: 1.25 }}>You are sending {usd(parseUsd(amount))} to {to.name}</div>
                <span className="chip ok" style={{ marginTop: 6 }}><Icon name="check" size={14} /> Trusted</span>
              </div>
            </div>
            <div className="summary">
              <div><span>Amount</span><b>{usd(parseUsd(amount))}</b></div>
              <div><span>Fee</span><b style={{ color: "#17613a" }}>Free</b></div>
              {leftToday !== null && !overLimit && <div><span>Left for 24 hours after this</span><b>{usd(leftToday - parseUsd(amount))}</b></div>}
            </div>
          </div>
          {overLimit ? (
            <>
              <Banner tone="amber" icon="clock">
                <span>
                  This is over your remaining {usd(leftToday!)} daily limit.{" "}
                  <span className="detail">{dev.guardianName} can approve it with 1 tap.</span>
                </span>
              </Banner>
              <button className="btn btn-primary" onClick={askCosign}>
                <Icon name="shield" /> Ask {dev.guardianName} to approve
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => setStep("pin")}><Icon name="send" /> Send {usd(parseUsd(amount))}</button>
          )}
          <button className="btn btn-ghost" onClick={() => setStep("amount")}>Change amount</button>
        </>
      )}
      {step === "amount" && to && (
        <>
          <div className="row">
            <Avatar name={to.name} state={state(to.light)} />
            <div className="grow stack" style={{ gap: 0 }}>
              <h2>{to.name}</h2>
              <StatusText state={state(to.light)} />
            </div>
          </div>
          {to.light === "red" && (
            <Banner tone="red" icon="alert">
              This person is not one of your trusted contacts. Your wallet will refuse this payment.
            </Banner>
          )}
          {to.light === "amber" && (
            <Banner tone="amber" icon="clock">
              New contact. {dev.guardianName} needs to approve them before you can pay them.
            </Banner>
          )}
          <div className="stack">
            <label className="label" htmlFor="amt">How much, in dollars?</label>
            <input id="amt" className="input money-input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <div className="quick">
              {[10, 20, 50].map((v) => (
                <button key={v} className="btn btn-ghost" aria-pressed={amount === String(v)} onClick={() => setAmount(String(v))}>
                  ${v}
                </button>
              ))}
            </div>
          </div>
          <ErrorBox error={error} />
          <div className="stack">
            <button
              className={`btn ${to.light === "red" ? "btn-ghost" : "btn-primary"}`}
              disabled={!amount}
              onClick={() => {
                try {
                  if (parseUsd(amount) <= 0n) throw new Error();
                  setError(null);
                  setStep(to.light === "green" ? "confirm" : "pin");
                } catch {
                  setError({ code: null, title: "Check the amount", detail: "Enter an amount like 20 or 20.50." });
                }
              }}
            >
              {to.light === "red" ? "Send anyway" : "Continue"}
            </button>
            <button className="btn btn-ghost" onClick={() => { setStep("pick"); setError(null); }}>
              Choose someone else
            </button>
          </div>
        </>
      )}
      {step === "pin" && to && (
        <>
          <PinPad title="Enter your PIN" hint={`Send ${usd(parseUsd(amount))} to ${to.name}`} onDone={send} />
          <ErrorBox error={error} />
        </>
      )}
      {step === "sending" && (
        <div className="stack center" style={{ marginTop: 40 }}>
          <Spinner label="Sending" />
          <h2>Sending {usd(parseUsd(amount))}...</h2>
        </div>
      )}
      {step === "cosign" && to && (
        <>
          <ErrorBox error={error} />
          <p>{dev.guardianName} can approve this payment with one tap from their phone.</p>
          <button className="btn btn-primary" onClick={askCosign}>
            <Icon name="shield" /> Ask {dev.guardianName} to approve {usd(parseUsd(amount))}
          </button>
        </>
      )}
      {step === "done" && to && hash && (
        <div className="stack center" style={{ marginTop: 32, gap: 18 }}>
          <Orbi mood="party" className="mascot-hero bob" size={150} />
          <h1>Sent</h1>
          <p style={{ margin: "0 auto" }}>
            {usd(parseUsd(amount))} to {to.name} at {new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
          </p>
          <a href={explorer(hash)} target="_blank" rel="noreferrer">
            Receipt on the public ledger
          </a>
          <Link className="btn btn-primary" href="/home">
            Done
          </Link>
        </div>
      )}
      {(step === "pick" || step === "done" || step === "stopped") && <Dock active="send" />}
    </>
  );
}
