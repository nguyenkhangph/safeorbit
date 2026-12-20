"use client";
import "@/lib/client/polyfill";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Keypair } from "@stellar/stellar-sdk";
import { calls, checkPin, parseUsd, usd, RULE } from "@safeorbit/core";
import { ErrorBox, Light, PinPad, Spinner, TopBar } from "@/components/ui";
import { api, CallFailed, config, explorer, prepareCosign, sendCall, type ApiError } from "@/lib/client/api";
import { device } from "@/lib/client/device";
import { useWallet } from "@/lib/client/useWallet";

type Step = "pick" | "amount" | "pin" | "sending" | "done" | "fake" | "cosign";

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
        const info = e instanceof CallFailed ? e.info : { code: null, title: "Not sent", detail: String(e) };
        if (info.code === 3221 && to.light === "green") {
          // Over the daily limit: offer the Guardian co-sign path (Rule 2).
          setError(info);
          setStep("cosign");
          return;
        }
        if (info.code) device.addReceipt({ at: new Date().toISOString(), kind: "blocked", amount: units.toString(), name: to.name, note: `${info.title} (${info.name} ${info.code})` });
        setError(info);
        setStep("amount");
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
      await api("/api/approvals", { wallet: dev.account, kind: "cosign", payee: to.address, payeeName: to.name, amount: units.toString(), cosign });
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
      <div className="card stack center" style={{ marginTop: 80 }}>
        <Spinner />
        <h2>Processing transaction...</h2>
        <p className="muted small">Please wait. This can take a few minutes.</p>
      </div>
    );
  }

  return (
    <>
      <TopBar right={<Link href="/home" className="toggle">Back</Link>} />
      {step === "pick" && (
        <div className="stack">
          <h1>Send money to</h1>
          {view.contacts.map((c) => (
            <button
              key={c.address}
              className="contact"
              onClick={() => {
                setTo({ address: c.address, name: c.name, light: c.status === "trusted" ? "green" : "amber" });
                setStep("amount");
              }}
            >
              <Light color={c.status === "trusted" ? "green" : "amber"} />
              <span className="grow">{c.name}</span>
              {c.status === "waiting" && <span className="pill">Waiting for {dev.guardianName}</span>}
            </button>
          ))}
          <Link href="/scan" className="btn btn-ghost">
            📷 Scan a QR code
          </Link>
          <Link href="/contacts" className="btn btn-ghost">
            + Add a new contact
          </Link>
        </div>
      )}
      {step === "amount" && to && (
        <div className="card stack">
          <div className="row">
            <Light color={to.light} />
            <h2 className="grow">{to.name}</h2>
          </div>
          {to.light === "red" && <div className="banner red small">This person is not in your trusted contacts. Your wallet will not allow this payment.</div>}
          {to.light === "amber" && <div className="banner amber small">New contact. {dev.guardianName} needs to approve them first.</div>}
          <label className="label" htmlFor="amt">Amount in dollars</label>
          <input id="amt" className="input" style={{ fontSize: "1.6em", fontWeight: 800 }} inputMode="decimal" placeholder="20" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="row">
            {[10, 20, 50].map((v) => (
              <button key={v} className="btn btn-ghost" onClick={() => setAmount(String(v))}>
                ${v}
              </button>
            ))}
          </div>
          <ErrorBox error={error} />
          <button
            className="btn btn-primary"
            disabled={!amount}
            onClick={() => {
              try {
                if (parseUsd(amount) <= 0n) throw new Error();
                setError(null);
                setStep("pin");
              } catch {
                setError({ code: null, title: "Check the amount", detail: "Enter an amount like 20 or 20.50" });
              }
            }}
          >
            {to.light === "red" ? "Send anyway" : "Continue"}
          </button>
        </div>
      )}
      {step === "pin" && to && (
        <div className="card stack">
          <p className="center">
            Send <b>{usd(parseUsd(amount))}</b> to <b>{to.name}</b>
          </p>
          <PinPad title="Enter your PIN" onDone={send} />
          <ErrorBox error={error} />
        </div>
      )}
      {step === "sending" && (
        <div className="card stack center">
          <Spinner />
          <h2>Sending...</h2>
        </div>
      )}
      {step === "cosign" && to && (
        <div className="card stack">
          <ErrorBox error={error} />
          <p>{dev.guardianName} can approve this payment with one tap.</p>
          <button className="btn btn-primary" onClick={askCosign}>
            Ask {dev.guardianName} to approve {usd(parseUsd(amount))}
          </button>
        </div>
      )}
      {step === "done" && to && hash && (
        <div className="card stack center">
          <h1>Sent ✅</h1>
          <p>
            Sent {usd(parseUsd(amount))} to {to.name} at {new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
          </p>
          <a href={explorer(hash)} target="_blank" rel="noreferrer">
            Receipt on the public ledger
          </a>
          <Link className="btn btn-primary" href="/home">
            Done
          </Link>
        </div>
      )}
    </>
  );
}

