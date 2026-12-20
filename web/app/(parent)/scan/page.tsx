"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ErrorBox, Light, Spinner, TopBar } from "@/components/ui";
import { api, config } from "@/lib/client/api";
import { useWallet } from "@/lib/client/useWallet";

interface LightResp {
  light: "green" | "amber" | "red";
  reason: string;
  name: string | null;
}

/** Accepts "G...", "C..." or "safeorbit:pay?to=G...&name=Utility". */
function parsePayload(raw: string): { address: string; name?: string } | null {
  const s = raw.trim();
  if (/^[GC][A-Z2-7]{55}$/.test(s)) return { address: s };
  try {
    const u = new URL(s.replace(/^safeorbit:/, "safeorbit://"));
    const to = u.searchParams.get("to");
    if (to) return { address: to, name: u.searchParams.get("name") ?? undefined };
  } catch {
    /* not a URL */
  }
  return null;
}

export default function ScanPage() {
  const { dev } = useWallet(60_000);
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<"off" | "on" | "unsupported">("off");
  const [manual, setManual] = useState("");
  const [found, setFound] = useState<{ address: string; name?: string } | null>(null);
  const [light, setLight] = useState<LightResp | null>(null);
  const [demoScammer, setDemoScammer] = useState<string | null>(null);

  useEffect(() => {
    config().then((c) => setDemoScammer(c.demoScammer)).catch(() => {});
  }, []);

  const check = useCallback(
    async (payload: string) => {
      const p = parsePayload(payload);
      if (!p || !dev) {
        setLight({ light: "red", reason: "invalid", name: null });
        return;
      }
      setFound(p);
      setLight(null);
      setLight(await api<LightResp>(`/api/payee?wallet=${dev.account}&address=${p.address}`));
    },
    [dev],
  );

  useEffect(() => {
    if (camera !== "on") return;
    const Detector = (globalThis as unknown as { BarcodeDetector?: new (o: object) => { detect(v: HTMLVideoElement): Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
    if (!Detector) {
      setCamera("unsupported");
      return;
    }
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (!video.current) return;
      video.current.srcObject = stream;
      await video.current.play();
      const det = new Detector({ formats: ["qr_code"] });
      while (!stop) {
        const codes = await det.detect(video.current).catch(() => []);
        if (codes[0]?.rawValue) {
          stop = true;
          setCamera("off");
          check(codes[0].rawValue);
          break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    })().catch(() => setCamera("unsupported"));
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [camera, check]);

  if (!dev) return <Spinner />;
  const name = light?.name ?? found?.name ?? "Unknown person";
  return (
    <>
      <TopBar right={<Link href="/send" className="toggle">Back</Link>} />
      <h1>Scan to pay</h1>
      {camera === "on" ? <video ref={video} muted playsInline /> : (
        <button className="btn btn-primary" onClick={() => setCamera("on")}>📷 Open camera</button>
      )}
      {camera === "unsupported" && <div className="banner amber small">This browser cannot scan QR codes. Paste the code below.</div>}
      <input className="input mono" placeholder="Or paste a payment code" value={manual} onChange={(e) => setManual(e.target.value)} />
      <button className="btn btn-ghost" disabled={!manual} onClick={() => check(manual)}>Check this code</button>
      {demoScammer && (
        <button className="btn btn-ghost small" onClick={() => check(`safeorbit:pay?to=${demoScammer}&name=${encodeURIComponent("Bank Security Dept.")}`)}>
          Demo: scan a stranger&apos;s QR code
        </button>
      )}
      {found && !light && <Spinner />}
      {found && light && (
        <div className="card stack">
          <div className="row">
            <Light color={light.light} />
            <h2 className="grow">{name}</h2>
          </div>
          {light.light === "green" && <div className="banner green">Safe: this is one of your trusted contacts.</div>}
          {light.light === "amber" && <div className="banner amber">New contact waiting for {dev.guardianName}&apos;s approval.</div>}
          {light.light === "red" && (
            <ErrorBox error={{ title: "Stop. This is not a trusted contact.", detail: "If someone is rushing you to pay, it is probably a scam. Call your Guardian first." }} />
          )}
          <button
            className={`btn ${light.light === "red" ? "btn-ghost" : "btn-primary"}`}
            onClick={() => router.push(`/send?to=${found.address}&name=${encodeURIComponent(name)}&light=${light.light}`)}
          >
            {light.light === "red" ? "Try to send anyway" : "Pay"}
          </button>
        </div>
      )}
    </>
  );
}
