"use client";
import "@/lib/client/polyfill";
import { use, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Keypair } from "@stellar/stellar-sdk";
import { makePinRecord, usd, USDC_UNIT } from "@safeorbit/core";
import { Banner, ErrorBox, Icon, Orbi, PinPad, Spinner, TopBar } from "@/components/ui";
import { api, CallFailed, type ApiError } from "@/lib/client/api";
import { createWalletFromInvite, type Progress } from "@/lib/client/createWallet";
import { device } from "@/lib/client/device";

type Step = "welcome" | "pin" | "duress" | "creating" | "busy" | "done";

interface PublicInvite {
  guardianName: string;
  guardianPhone?: string;
  guardian: string;
  dailyLimitUsd: number;
  contacts: Array<{ name: string }>;
  expiresAt: number;
}

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  // Ask the server first: a used, expired or edited link stops here,
  // before any PIN or account is created.
  const [invite, setInvite] = useState<{ inv?: PublicInvite; err?: ApiError } | null>(null);
  useEffect(() => {
    api<PublicInvite>(`/api/invites/${encodeURIComponent(token)}`)
      .then((inv) => setInvite({ inv }))
      .catch((e) => setInvite({ err: e instanceof CallFailed ? e.info : { code: null, title: "No connection", detail: "Please try again." } }));
  }, [token]);
  const [step, setStep] = useState<Step>("welcome");
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [lastDuress, setLastDuress] = useState("");
  const keys = useRef<{ parent: Keypair; duress: Keypair } | null>(null);
  const [took, setTook] = useState<number | null>(null);

  if (!invite) return <Spinner label="Checking your invite" />;
  if (invite.err) {
    return (
      <>
        <TopBar />
        <div className="card stack center" role="alert">
          <Orbi mood="sleep" className="mascot-hero" size={130} />
          <h1>{invite.err.title}</h1>
          <p style={{ margin: "0 auto" }}>{invite.err.detail}</p>
        </div>
      </>
    );
  }
  const inv = invite.inv!;

  const create = async (duressPin: string) => {
    setStep("creating");
    setError(null);
    setProgress(null);
    setLastDuress(duressPin);
    const t0 = performance.now();
    try {
      const pins = await makePinRecord(pin, duressPin);
      // Same keys on "Try again": nothing is half-created twice.
      keys.current ??= { parent: Keypair.random(), duress: Keypair.random() };
      const { parent, duress } = keys.current;
      const r = await createWalletFromInvite({ token, parent, duress, parentName: name || "Mom" }, setProgress);
      device.setParent({
        account: r.account,
        parentSecret: parent.secret(),
        duressSecret: duress.secret(),
        pins,
        parentName: name || "Mom",
        guardianName: inv.guardianName,
        guardianPhone: inv.guardianPhone,
        guardian: inv.guardian,
        dailyLimitUsd: inv.dailyLimitUsd,
        receipts: [{ at: new Date().toISOString(), kind: "contact", name: "Wallet created", hash: r.createTx }],
      });
      setTook(Math.round((performance.now() - t0) / 1000));
      setStep("done");
    } catch (e) {
      const info = e instanceof CallFailed ? e.info : { code: null, title: "Could not create the wallet", detail: "Please try again." };
      if (info.status === 409 || info.status === 410) setInvite({ err: info });
      setError(info);
      // A busy network keeps the PINs: one tap retries the whole setup.
      setStep(info.status === 503 ? "busy" : "welcome");
    }
  };

  return (
    <>
      <TopBar />
      {step === "welcome" && (
        <div className="card stack">
          <img className="photo banner-photo" src="/img/invite.webp" width={1200} height={800} alt="A daughter hands her mother a phone at the kitchen table; both are smiling." />
          <div className="steps" aria-label="Step 1 of 3"><span className="on" /><span /><span /></div>
          <h1>{inv.guardianName} made a safe wallet for you</h1>
          <div className="checks">
            <div><span className="dot"><Icon name="check" size={16} /></span> Only trusted people can be paid</div>
            <div><span className="dot"><Icon name="check" size={16} /></span> Daily limit {usd(BigInt(Math.round(inv.dailyLimitUsd * 100)) * (USDC_UNIT / 100n))}</div>
            <div><span className="dot"><Icon name="check" size={16} /></span> No passwords to remember</div>
          </div>
          <p className="muted small">Trusted: {[`${inv.guardianName} (Guardian)`, ...inv.contacts.map((c) => c.name)].join(", ")}</p>
          <label className="label" htmlFor="pname">What should we call you?</label>
          <input id="pname" className="input" placeholder="Mom" value={name} onChange={(e) => setName(e.target.value)} />
          <ErrorBox error={error} />
          <button className="btn btn-primary" onClick={() => setStep("pin")}>
            Set up my wallet
          </button>
          <p className="small muted">No passwords to write down. No fees.</p>
        </div>
      )}
      {step === "pin" && (
        <div className="card stack">
          <PinPad
            title="Choose a 4-digit PIN"
            hint="You will use it every time you send money."
            onDone={(p) => {
              setPin(p);
              setStep("duress");
            }}
          />
        </div>
      )}
      {step === "duress" && (
        <div className="card stack">
          <Banner tone="amber" icon="shield">
            <span className="detail">
              Now choose a different <b>emergency PIN</b>. If anyone ever forces you to send money, type it instead.
              The app will look like it is sending, but it quietly locks your wallet and alerts {inv.guardianName}.
            </span>
          </Banner>
          <PinPad
            title="Choose your emergency PIN"
            onDone={(p) => {
              if (p === pin) {
                setError({ code: null, title: "Use a different PIN", detail: "The emergency PIN must be different." });
                return;
              }
              create(p);
            }}
          />
          <ErrorBox error={error} />
        </div>
      )}
      {step === "creating" && (
        <div className="card stack center" aria-live="polite">
          <Spinner />
          <h2>Creating your wallet...</h2>
          {progress ? (
            <>
              <p className="small">The network is busy, so we are adding your safety rules one by one.</p>
              <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
                <span style={{ width: `${Math.round((progress.done / Math.max(progress.total, 1)) * 100)}%` }} />
              </div>
              <p className="small muted">
                {progress.label} ({progress.done} of {progress.total} done). Please keep this page open.
              </p>
            </>
          ) : (
            <p className="muted small">This takes a few seconds.</p>
          )}
        </div>
      )}
      {step === "busy" && (
        <div className="card stack center" role="alert">
          <Orbi mood="sleep" className="mascot-hero" size={120} />
          <h1>{error?.title ?? "Network is busy right now"}</h1>
          <p style={{ margin: "0 auto" }}>{error?.detail}</p>
          <button className="btn btn-primary" onClick={() => create(lastDuress)}>
            Try again
          </button>
        </div>
      )}
      {step === "done" && (
        <div className="card stack center">
          <span className="done-mark"><Icon name="check" size={40} /></span>
          <h1>You are all set</h1>
          <p className="muted" style={{ margin: "0 auto" }}>Your wallet was ready in {took} seconds.</p>
          <button className="btn btn-primary" onClick={() => router.replace("/home")}>
            Open my wallet
          </button>
        </div>
      )}
    </>
  );
}
