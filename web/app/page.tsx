"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon, Orbi, TopBar } from "@/components/ui";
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
        <div className="row" style={{ alignItems: "flex-end" }}>
          <h1 className="grow">Your money only orbits people you trust.</h1>
          <Orbi mood="happy" className="bob" size={96} />
        </div>
        <p className="muted">A safer, simpler wallet for parents and the family who looks out for them.</p>
      </div>
      <div className="features">
        <div className="feature"><span className="ico-tile"><Icon name="shield" size={20} /></span> Pays only people you trust</div>
        <div className="feature"><span className="ico-tile"><Icon name="users" size={20} /></span> New people wait for family</div>
        <div className="feature"><span className="ico-tile"><Icon name="lock" size={20} /></span> A secret PIN locks everything</div>
      </div>
      <Link className="btn btn-primary demo-cta" href="/demo">
        <Icon name="send" /> Try the Live Demo (about 90 seconds)
      </Link>
      <div className="stack">
        {hasWallet && (
          <Link className="btn btn-ghost" href="/home">
            <Icon name="home" /> Open my wallet
          </Link>
        )}
        <Link className="btn btn-ghost" href="/guardian">
          <Icon name="shield" /> {isGuardian ? "Guardian dashboard" : "Set this up for a parent"}
        </Link>
      </div>
      <details>
        <summary>I got an invite link</summary>
        <p className="small muted">Open the link from your family on your phone. That is all you need: no passwords, no app store.</p>
      </details>
      <p className="small muted">Stellar testnet demo with test money.</p>
    </>
  );
}
