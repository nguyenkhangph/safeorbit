import type { Metadata, Viewport } from "next";
import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/bricolage-grotesque/700.css";
import "@fontsource/bricolage-grotesque/800.css";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://safeorbit-lyart.vercel.app",
  ),
  title: "SafeOrbit - Your money only orbits people you trust",
  description: "A family smart wallet on Stellar that protects parents from transfer scams and coercion.",
  openGraph: {
    title: "SafeOrbit",
    description: "A family wallet for parents. Payments go only to people you trust.",
    images: [{ url: "/img/og.jpg", width: 1200, height: 630 }],
  },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#fff4e4", viewportFit: "cover" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="senior">
      <body>
        <main className="shell">
          {children}
          <footer className="footer">
            <a href="https://github.com/nguyenkhangph/safeorbit" target="_blank" rel="noreferrer">Code on GitHub</a>
            <a href="/proof">Proof on testnet</a>
            <a href="/demo">Live demo</a>
          </footer>
        </main>
      </body>
    </html>
  );
}
