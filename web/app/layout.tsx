import type { Metadata, Viewport } from "next";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "./globals.css";
import { AmbientBackground } from "@/components/Scenes";

export const metadata: Metadata = {
  title: "SafeOrbit - Your money only orbits people you trust",
  description: "A family smart wallet on Stellar that protects parents from transfer scams and coercion.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#155e4b" };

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
