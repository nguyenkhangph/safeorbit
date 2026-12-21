"use client";
import dynamic from "next/dynamic";

// three.js only loads in the browser, after first paint.
const OrbitScene = dynamic(() => import("./OrbitScene"), { ssr: false });

export function AmbientBackground() {
  return <OrbitScene variant="ambient" className="bg-scene" />;
}

export function HeroScene({ fallback }: { fallback: React.ReactNode }) {
  return (
    <div className="hero-scene">
      <OrbitScene variant="hero" className="hero-canvas" fallback={fallback} />
    </div>
  );
}
