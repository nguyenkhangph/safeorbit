"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { device } from "@/lib/client/device";

export function TopBar({ right }: { right?: ReactNode }) {
  return (
    <div className="topbar">
      <Link href="/" className="brand">
        <span className="brand-dot" aria-hidden /> SafeOrbit
      </Link>
      <div className="row">{right ?? <SeniorToggle />}</div>
    </div>
  );
}

export function SeniorToggle() {
  const [on, setOn] = useState(true);
  useEffect(() => setOn(device.senior()), []);
  useEffect(() => {
    document.documentElement.classList.toggle("senior", on);
  }, [on]);
  return (
    <button
      className="toggle"
      aria-pressed={on}
      onClick={() => {
        device.setSenior(!on);
        setOn(!on);
      }}
    >
      {on ? "Large text: on" : "Large text: off"}
    </button>
  );
}

export function Light({ color }: { color: "green" | "amber" | "red" }) {
  const label = color === "green" ? "Safe" : color === "amber" ? "Waiting" : "Not trusted";
  return <span className={`light ${color}`} role="img" aria-label={label} />;
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Working" />;
}

export function PinPad({ length = 4, onDone, title }: { length?: number; onDone: (pin: string) => void; title: string }) {
  const [pin, setPin] = useState("");
  useEffect(() => {
    if (pin.length === length) {
      const p = pin;
      setPin("");
      onDone(p);
    }
  }, [pin, length, onDone]);
  const press = (d: string) => setPin((p) => (p.length < length ? p + d : p));
  return (
    <div className="stack">
      <h2 className="center">{title}</h2>
      <div className="dots" aria-label={`${pin.length} of ${length} digits`}>
        {Array.from({ length }).map((_, i) => (
          <span key={i} className={i < pin.length ? "on" : ""} />
        ))}
      </div>
      <div className="pad">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} onClick={() => press(d)}>
            {d}
          </button>
        ))}
        <button onClick={() => setPin("")} aria-label="Clear">
          ×
        </button>
        <button onClick={() => press("0")}>0</button>
        <button onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete">
          ⌫
        </button>
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error: { title: string; detail: string; code?: number | null; name?: string } | null }) {
  if (!error) return null;
  return (
    <div className="banner red stack" role="alert">
      <div>{error.title}</div>
      <div className="small" style={{ fontWeight: 400 }}>
        {error.detail}
      </div>
      {error.code ? (
        <details>
          <summary>Details</summary>
          <span className="mono">
            On-chain policy: {error.name} ({error.code})
          </span>
        </details>
      ) : null}
    </div>
  );
}
