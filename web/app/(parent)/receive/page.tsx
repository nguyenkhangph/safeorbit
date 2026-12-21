"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Icon, Spinner, TopBar, Dock } from "@/components/ui";
import { useWallet } from "@/lib/client/useWallet";

export default function Receive() {
  const { dev } = useWallet(60_000);
  const [img, setImg] = useState<string | null>(null);
  useEffect(() => {
    if (!dev) return;
    QRCode.toDataURL(`safeorbit:pay?to=${dev.account}&name=${encodeURIComponent(dev.parentName)}`, { margin: 1, width: 480 }).then(setImg);
  }, [dev]);
  if (!dev) return <Spinner />;
  return (
    <>
      <TopBar back="/home" />
      <div className="stack" style={{ gap: 8 }}>
        <h1>Get paid</h1>
        <p className="muted">Show this code to the person paying you.</p>
      </div>
      <div className="qr">{img ? <img src={img} alt="Your payment code" /> : <Spinner />}</div>
      <button className="btn btn-ghost" onClick={() => navigator.share?.({ text: `Pay ${dev.parentName} with SafeOrbit: safeorbit:pay?to=${dev.account}` })}>
        <Icon name="share" /> Share my payment code
      </button>
      <details>
        <summary>Show the technical address</summary>
        <div className="mono">{dev.account}</div>
      </details>
      <Dock active="receive" />
    </>
  );
}
