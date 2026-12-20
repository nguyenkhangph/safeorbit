"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Spinner, TopBar } from "@/components/ui";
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
      <TopBar right={<Link href="/home" className="toggle">Back</Link>} />
      <div className="card stack center">
        <h1>Get paid</h1>
        <p className="muted">Show this code to the person paying you.</p>
        <div className="qr">{img ? <img src={img} alt="Your payment QR code" /> : <Spinner />}</div>
        <button className="btn btn-ghost" onClick={() => navigator.share?.({ text: `Pay ${dev.parentName} with SafeOrbit: safeorbit:pay?to=${dev.account}` })}>
          Share
        </button>
        <details>
          <summary>Show technical address</summary>
          <div className="mono">{dev.account}</div>
        </details>
      </div>
    </>
  );
}
