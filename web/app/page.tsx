"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon, TopBar } from "@/components/ui";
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
      <figure className="hero-photo">
        <img
          src="/img/hero.webp"
          width={1400}
          height={933}
          alt="An older mother holds her phone at the kitchen table while her adult daughter leans in beside her, both smiling."
          fetchPriority="high"
        />
        <figcaption>
          <span className="light" aria-hidden="true" /> Her daughter is her Guardian
        </figcaption>
      </figure>
      <div className="stack" style={{ gap: 14 }}>
        <h1>Your money only orbits people you trust.</h1>
        <p className="muted">
          A family wallet for parents. Payments go only to trusted contacts. New contacts wait until a family Guardian
          approves them. If someone pressures you, a second PIN quietly locks everything.
        </p>
      </div>
      <div className="stack">
        {hasWallet && (
          <Link className="btn btn-primary" href="/home">
            <Icon name="home" /> Open my wallet
          </Link>
        )}
        <Link className={`btn ${hasWallet ? "btn-ghost" : "btn-primary"}`} href="/guardian">
          <Icon name="shield" /> {isGuardian ? "Guardian dashboard" : "Set this up for a parent"}
        </Link>
      </div>
      <p className="small muted">
        Got an invite link from your family? Open it on your phone. That is all you need. This is a Stellar testnet demo
        with test money.
      </p>
    </>
  );
}
