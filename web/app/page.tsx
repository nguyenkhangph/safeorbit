"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Icon, TopBar } from "@/components/ui";
import { HeroScene } from "@/components/Scenes";
import { device } from "@/lib/client/device";

/** The landing illustration: Mom at the center, family on the orbit, a stranger outside it. */
function HeroOrbit() {
  const ring = [
    { a: -90, label: "A", fill: "var(--pine)" },
    { a: 30, label: "E", fill: "var(--pine)" },
    { a: 150, label: "P", fill: "var(--pine)" },
  ];
  return (
    <svg className="hero-orbit" viewBox="0 0 240 200" role="img" aria-label="Your money moves only between you and the people on your trusted orbit. Strangers stay outside.">
      <circle cx="110" cy="100" r="70" fill="none" stroke="var(--pine)" strokeOpacity="0.35" strokeWidth="1.5" />
      <circle cx="110" cy="100" r="30" fill="var(--pine)" />
      <text x="110" y="106" textAnchor="middle" fontSize="16" fontWeight="700" fill="#fff" fontFamily="inherit">Mom</text>
      {ring.map((p) => {
        const x = 110 + 70 * Math.cos((p.a * Math.PI) / 180);
        const y = 100 + 70 * Math.sin((p.a * Math.PI) / 180);
        return (
          <g key={p.a}>
            <circle cx={x} cy={y} r="14" fill={p.fill} stroke="var(--paper)" strokeWidth="3" />
            <text x={x} y={y + 5} textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff" fontFamily="inherit">{p.label}</text>
          </g>
        );
      })}
      <g>
        <circle cx="214" cy="36" r="14" fill="var(--alarm-wash)" stroke="var(--alarm)" strokeWidth="1.5" strokeDasharray="3 2.5" />
        <text x="214" y="41" textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--alarm)" fontFamily="inherit">?</text>
        <path d="M198 46 L170 64" stroke="var(--alarm)" strokeWidth="1.5" strokeDasharray="3 3" />
        <path d="M176 54 L186 64 M186 54 L176 64" stroke="var(--alarm)" strokeWidth="2.2" strokeLinecap="round" />
      </g>
    </svg>
  );
}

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
      <HeroScene fallback={<HeroOrbit />} />
      <p className="small muted center" style={{ margin: "-12px auto 0" }}>Family stays on the orbit. Strangers get pushed back out.</p>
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
