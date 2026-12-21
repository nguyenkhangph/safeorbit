import type { Metadata, Viewport } from "next";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/bricolage-grotesque/700.css";
import "@fontsource/bricolage-grotesque/800.css";
import "./globals.css";
import { AmbientBackground } from "@/components/Scenes";

export const metadata: Metadata = {
  title: "SafeOrbit - Your money only orbits people you trust",
  description: "A family smart wallet on Stellar that protects parents from transfer scams and coercion.",
  openGraph: {
    title: "SafeOrbit",
    description: "A family wallet for parents. Payments go only to people you trust.",
    images: [{ url: "/img/og.jpg", width: 1200, height: 630 }],
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2448c7" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="senior">
      <body>
        <AmbientBackground />
        <main className="shell">{children}</main>
      </body>
    </html>
  );
}
