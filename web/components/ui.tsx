"use client";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { device } from "@/lib/client/device";

/* ---- icons (inline SVG, 24px grid, stroke) ------------------------------ */
const paths = {
  send: "M5 12h14M13 6l6 6-6 6",
  receive: "M12 5v14M6 13l6 6 6-6",
  phone: "M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16 16 0 0 1 4.5 5.5a2 2 0 0 1 2-2z",
  scan: "M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M4 12h16",
  plus: "M12 5v14M5 12h14",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  shield: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  alert: "M12 4l9 16H3zM12 10v4M12 17.5v.01",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  chevron: "M9 6l6 6-6 6",
  back: "M15 6l-6 6 6 6",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14a6 6 0 0 1 3.5 6",
  share: "M12 3v12M7 8l5-5 5 5M5 14v5a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-5",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  x: "M6 6l12 12M18 6L6 18",
} as const;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 24, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={paths[name]} />
    </svg>
  );
}

/** The logo: a center dot with one orbiting satellite. */
export function OrbitMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="11" fill="#a996ff" stroke="#111" strokeWidth="2.5" />
      <ellipse cx="16" cy="17" rx="15" ry="4.5" fill="none" stroke="#111" strokeWidth="2.5" transform="rotate(-14 16 17)" />
      <circle cx="12.5" cy="14" r="2" fill="#111" />
      <circle cx="19.5" cy="14" r="2" fill="#111" />
    </svg>
  );
}

export function TopBar({ right, back }: { right?: ReactNode; back?: string }) {
  return (
    <header className="topbar">
      {back ? (
        <Link href={back} className="chip-btn" aria-label="Go back">
          <Icon name="back" size={20} /> Back
        </Link>
      ) : (
        <Link href="/" className="brand">
          <OrbitMark /> SafeOrbit
        </Link>
      )}
      <div className="row">{right ?? <SeniorToggle />}</div>
    </header>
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
      className="chip-btn"
      aria-pressed={on}
      onClick={() => {
        device.setSenior(!on);
        setOn(!on);
      }}
    >
      <span aria-hidden="true" style={{ fontSize: on ? "1.2em" : "0.95em", lineHeight: 1 }}>
        Aa
      </span>
      {on ? "Large text" : "Normal text"}
    </button>
  );
}

export function Light({ color }: { color: "green" | "amber" | "red" }) {
  const label = color === "green" ? "Trusted" : color === "amber" ? "Waiting for approval" : "Not trusted";
  return <span className={`light ${color}`} role="img" aria-label={label} />;
}

export function initials(name: string): string {
  const words = name.replace(/\(.*?\)/g, "").trim().split(/\s+/);
  return (words[0]?.[0] ?? "?").toUpperCase() + (words[1]?.[0] ?? "").toUpperCase();
}

export function Avatar({ name, state = "trusted" }: { name: string; state?: "trusted" | "waiting" | "unknown" }) {
  return (
    <span className={`avatar ${state === "trusted" ? "" : state}`} aria-hidden="true">
      {state === "unknown" ? <Icon name="alert" size={22} /> : initials(name)}
    </span>
  );
}

/** Portrait avatar for the two people the demo family is built around. */
export function PhotoAvatar({ who, size = "md" }: { who: "parent" | "guardian"; size?: "md" | "lg" }) {
  return (
    <span className={`avatar photo-avatar ${who === "parent" ? "parent" : ""} ${size === "lg" ? "lg" : ""}`} aria-hidden="true">
      <img src={`/img/${who}.webp`} alt="" width={128} height={128} loading="lazy" />
    </span>
  );
}

export function StatusText({ state }: { state: "trusted" | "waiting" | "unknown" }) {
  const map = {
    trusted: { icon: "check" as const, text: "Trusted" },
    waiting: { icon: "clock" as const, text: "Waiting for approval" },
    unknown: { icon: "alert" as const, text: "Not a trusted contact" },
  }[state];
  return (
    <span className={`status ${state}`}>
      <Icon name={map.icon} size={16} /> {map.text}
    </span>
  );
}

/**
 * The trust orbit: the balance sits at the center, trusted people sit on the
 * ring (amber while they wait for the Guardian). Turns red when locked.
 */
export function Orbit({
  center,
  people,
  locked = false,
}: {
  center: ReactNode;
  people: Array<{ name: string; state: "trusted" | "waiting" }>;
  locked?: boolean;
}) {
  const r = 44; // ring radius in viewBox units (0..100)
  const shown = people.slice(0, 8);
  const summary = `${people.filter((p) => p.state === "trusted").length} trusted contacts${
    people.some((p) => p.state === "waiting") ? `, ${people.filter((p) => p.state === "waiting").length} waiting` : ""
  }`;
  return (
    <div className={`orbit ${locked ? "locked" : ""}`} role="group" aria-label={summary}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="ring" cx="50" cy="50" r={r} fill="none" stroke="var(--brand)" strokeOpacity={locked ? 1 : 0.35} strokeWidth="0.8" strokeDasharray={locked ? "2 1.6" : undefined} />
        <circle cx="50" cy="50" r={r - 9} fill="var(--surface)" stroke="var(--line)" strokeWidth="0.5" />
        {shown.map((p, i) => {
          const a = (-90 + (360 / Math.max(shown.length, 1)) * i) * (Math.PI / 180);
          const x = 50 + r * Math.cos(a);
          const y = 50 + r * Math.sin(a);
          const waiting = p.state === "waiting";
          return (
            <g key={`${p.name}-${i}`}>
              <circle cx={x} cy={y} r="6.2" fill={waiting ? "var(--amber-wash)" : "var(--brand)"} stroke={waiting ? "var(--amber)" : "var(--paper)"} strokeWidth="1" strokeDasharray={waiting ? "1.4 1" : undefined} />
              <text x={x} y={y + 1.6} textAnchor="middle" fontSize="4.4" fontWeight="700" fill={waiting ? "var(--amber)" : "#fff"} fontFamily="inherit">
                {initials(p.name)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="orbit-center">{center}</div>
    </div>
  );
}

export function Spinner({ label = "Working" }: { label?: string }) {
  return <div className="spinner" role="status" aria-label={label} />;
}

export function PinPad({ length = 4, onDone, title, hint }: { length?: number; onDone: (pin: string) => void; title: string; hint?: string }) {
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
    <div className="stack" style={{ gap: 16 }}>
      <div className="stack center" style={{ gap: 4 }}>
        <h2>{title}</h2>
        {hint && <p className="small muted" style={{ margin: "0 auto" }}>{hint}</p>}
      </div>
      <div className="dots" role="status" aria-label={`${pin.length} of ${length} digits entered`}>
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
        <button className="aux" onClick={() => setPin("")} aria-label="Clear">
          <Icon name="x" />
        </button>
        <button onClick={() => press("0")}>0</button>
        <button className="aux" onClick={() => setPin((p) => p.slice(0, -1))} aria-label="Delete last digit">
          <Icon name="back" />
        </button>
      </div>
    </div>
  );
}

export function ErrorBox({ error }: { error: { title: string; detail: string; code?: number | null; name?: string } | null }) {
  if (!error) return null;
  return (
    <div className="banner red" role="alert">
      <Icon name="alert" />
      <div className="stack" style={{ gap: 4 }}>
        <div>{error.title}</div>
        <div className="detail small">{error.detail}</div>
        {error.code ? (
          <details>
            <summary>Technical details</summary>
            <span className="mono">
              Blocked on-chain by policy {error.name} ({error.code})
            </span>
          </details>
        ) : null}
      </div>
    </div>
  );
}

export function Banner({ tone, icon, children }: { tone: "green" | "amber" | "red"; icon: IconName; children: ReactNode }) {
  return (
    <div className={`banner ${tone}`} role={tone === "red" ? "alert" : "status"}>
      <Icon name={icon} />
      <div>{children}</div>
    </div>
  );
}

/**
 * Orbi, the SafeOrbit mascot: a small planet with a ring and googly eyes.
 * Moods mirror what just happened so Mom reads the state before the words.
 */
export function Orbi({ mood = "happy", className = "", size = 140 }: { mood?: "happy" | "stop" | "sleep" | "party"; className?: string; size?: number }) {
  const body = { happy: "#a996ff", stop: "#ff4b55", sleep: "#8fd3ff", party: "#c6f36b" }[mood];
  const eyes =
    mood === "sleep" ? (
      <g stroke="#111" strokeWidth="4" strokeLinecap="round" fill="none">
        <path d="M58 70q8 7 16 0" />
        <path d="M86 70q8 7 16 0" />
      </g>
    ) : (
      <g>
        <ellipse cx="66" cy="66" rx="13" ry={mood === "stop" ? 15 : 14} fill="#fff" stroke="#111" strokeWidth="3.5" />
        <ellipse cx="94" cy="66" rx="13" ry={mood === "stop" ? 15 : 14} fill="#fff" stroke="#111" strokeWidth="3.5" />
        <circle cx={mood === "stop" ? 66 : 69} cy={mood === "stop" ? 66 : 69} r="6" fill="#111" />
        <circle cx={mood === "stop" ? 94 : 97} cy={mood === "stop" ? 66 : 69} r="6" fill="#111" />
        <circle cx={mood === "stop" ? 64 : 71} cy={mood === "stop" ? 63 : 66} r="2" fill="#fff" />
        <circle cx={mood === "stop" ? 92 : 99} cy={mood === "stop" ? 63 : 66} r="2" fill="#fff" />
        {mood === "stop" && <path d="M52 47l20 8M108 47l-20 8" stroke="#111" strokeWidth="4" strokeLinecap="round" />}
      </g>
    );
  const mouth =
    mood === "stop" ? <rect x="70" y="92" width="20" height="9" rx="4.5" fill="#111" />
    : mood === "sleep" ? <path d="M73 96q7 4 14 0" stroke="#111" strokeWidth="4" fill="none" strokeLinecap="round" />
    : <path d="M66 90q14 16 28 0z" fill="#111" stroke="#111" strokeWidth="3" strokeLinejoin="round" />;
  return (
    <svg className={`mascot ${className}`} width={size} height={size} viewBox="0 0 160 160" role="img" aria-label={`Orbi the mascot, ${mood === "stop" ? "saying stop" : mood === "sleep" ? "asleep, the wallet is locked" : mood === "party" ? "celebrating" : "smiling"}`}>
      <ellipse cx="80" cy="84" rx="74" ry="20" fill="none" stroke="#111" strokeWidth="5" transform="rotate(-14 80 84)" />
      <circle cx="80" cy="76" r="50" fill={body} stroke="#111" strokeWidth="5" />
      <g transform="rotate(-14 80 84)">
        <path d="M6 84A74 20 0 0 0 154 84" fill="none" stroke="#111" strokeWidth="9" strokeLinecap="round" />
        <path d="M6 84A74 20 0 0 0 154 84" fill="none" stroke="#ffd84d" strokeWidth="3.5" strokeLinecap="round" />
      </g>
      {eyes}
      {mouth}
      {mood !== "stop" && <><circle cx="52" cy="88" r="6" fill="#ff7a59" opacity=".7" /><circle cx="108" cy="88" r="6" fill="#ff7a59" opacity=".7" /></>}
      {mood === "party" && <g stroke="#111" strokeWidth="3.5" strokeLinecap="round"><path d="M22 30l6 6M138 26l-6 8M146 60l-9 2M14 62l9 1" /></g>}
      {mood === "stop" && <g><rect x="112" y="14" width="40" height="40" rx="10" fill="#fff" stroke="#111" strokeWidth="4" transform="rotate(12 132 34)" /><path d="M124 34h16" stroke="#c4001a" strokeWidth="6" strokeLinecap="round" transform="rotate(12 132 34)" /></g>}
      {mood === "sleep" && <text x="118" y="34" fontSize="22" fontWeight="800" fill="#111" fontFamily="sans-serif">z</text>}
    </svg>
  );
}

/** Floating black pill navigation for the Parent's screens. */
export function Dock({ active }: { active: "home" | "send" | "contacts" | "receive" }) {
  const items: Array<{ id: typeof active; href: string; icon: IconName; label: string }> = [
    { id: "home", href: "/home", icon: "home", label: "Home" },
    { id: "send", href: "/send", icon: "send", label: "Send" },
    { id: "contacts", href: "/contacts", icon: "users", label: "People" },
    { id: "receive", href: "/receive", icon: "receive", label: "Receive" },
  ];
  return (
    <nav className="dock" aria-label="Main">
      {items.map((i) => (
        <Link key={i.id} href={i.href} aria-current={i.id === active ? "page" : undefined}>
          <Icon name={i.icon} size={22} />
          <span>{i.label}</span>
        </Link>
      ))}
    </nav>
  );
}
