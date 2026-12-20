"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { TopBar } from "@/components/ui";
import { device } from "@/lib/client/device";

export default function Landing() {
  const [hasWallet, setHasWallet] = useState(false);
  const [isGuardian, setIsGuardian] = useState(false);
  useEffect(() => {
    setHasWallet(Boolean(device.parent()));
    setIsGuardian(Boolean(device.guardian()));
  }, []);
  return (
    <>
      <TopBar />
      <div className="card stack">
        <h1>Your money only orbits people you trust.</h1>
        <p className="muted">
          SafeOrbit is a family wallet. Money can only go to trusted contacts, new contacts wait until a family Guardian
          approves them, and an emergency PIN quietly locks everything if someone is pressuring you.
        </p>
      </div>
      <div className="big3">
        {hasWallet && (
          <Link className="btn btn-primary" href="/home">
            <span className="icon">🏠</span> Open my wallet
          </Link>
        )}
        <Link className={`btn ${hasWallet ? "btn-ghost" : "btn-primary"}`} href="/guardian">
          <span className="icon">🛡️</span> {isGuardian ? "Guardian dashboard" : "I'm setting this up for a parent"}
        </Link>
      </div>
      <p className="small muted center">
        Got an invite link from your family? Just open it, that is all you need.
        <br />
        Stellar testnet demo. Test money only.
      </p>
    </>
  );
}
