import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { Suspense } from "react";

import { AppNav } from "@/components/ui/AppNav";
import { IEX_ATTRIBUTION } from "@/components/ui/attribution";
import { COINGECKO_URL } from "@/components/ui/truth";
import { WalletButton } from "@/components/wallet/WalletButton";
import { WalletProvider } from "@/components/wallet/WalletProvider";

import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "truetrack · what is really moving markets", template: "%s · truetrack" },
  description:
    "What moved today among tokenised stocks and ETFs on Solana, and whether each token really tracks its stock. Market data from CoinGecko.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#15171b" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable}`}>
      <body>
        {/* Wallet state for every page, so "Connect wallet" opens Privy in place anywhere. */}
        <WalletProvider>
          <a href="#main" className="skip-link">
            Skip to content
          </a>
          <header className="topbar">
            <div className="container topbar-in">
              <Link href="/" className="logo" aria-label="truetrack home">
                true<i>track</i>
              </Link>
              <Suspense fallback={<nav className="nav-links" aria-label="Main" />}>
                <AppNav variant="top" />
              </Suspense>
              <span className="spacer" />
              <WalletButton />
            </div>
          </header>

          <main id="main" className="container page" tabIndex={-1}>
            {children}
          </main>

          <footer className="container footer">
            <span>
              Market data:{" "}
              <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">
                Data provided by CoinGecko
              </a>
            </span>
            <span>
              Real stock prices: Alpaca (IEX), with Yahoo Finance as fallback ({IEX_ATTRIBUTION}). Trading sessions: Yahoo Finance
            </span>
            <span>Tokenised stocks are tokens issued by third parties, not shares. Nothing here is investment advice.</span>
          </footer>

          <Suspense fallback={null}>
            <AppNav variant="tabbar" />
          </Suspense>
        </WalletProvider>
      </body>
    </html>
  );
}
