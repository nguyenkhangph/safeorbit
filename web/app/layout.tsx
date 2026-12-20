import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SafeOrbit - Your money only orbits people you trust",
  description: "A family smart wallet on Stellar that protects parents from transfer scams and coercion.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#1f4fd8" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="senior">
      <body>
        <main className="shell">{children}</main>
      </body>
    </html>
  );
}
