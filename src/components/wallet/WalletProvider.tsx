"use client";

import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { PrivyProvider, usePrivy, type PrivyClientConfig } from "@privy-io/react-auth";
import { toSolanaWalletConnectors, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";

import { UNCONFIGURED_WALLET, WalletContext, type SolanaWallet } from "./wallet-context";

/** Public Privy app ID (not a secret). Without it the app still works read-only. */
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim() ?? "";

const solanaConnectors = toSolanaWalletConnectors({ shouldAutoConnect: true });

/** Created once: reads and simulations go through our server (see /api/rpc), so any RPC key stays server-side. */
const SOLANA_RPCS = {
  "solana:mainnet": {
    rpc: createSolanaRpc("/api/rpc"),
    rpcSubscriptions: createSolanaRpcSubscriptions("wss://api.mainnet-beta.solana.com"),
    blockExplorerUrl: "https://solscan.io",
  },
};

/** Follows the system light/dark setting, like the rest of the app (globals.css). */
const DARK_QUERY = "(prefers-color-scheme: dark)";
function usePrefersDark(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(DARK_QUERY);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(DARK_QUERY).matches,
    () => false,
  );
}

/** Clear theme values for the Privy modal: surface, accent and ink from globals.css. */
const CLEAR = {
  light: { theme: "light", accent: "#2f5be8", ink: "#0d0f12" },
  dark: { theme: "#15171b", accent: "#6b8cff", ink: "#f2f3f5" },
} as const;

/** truetrack wordmark for the top of the Privy modal. */
function Wordmark({ ink, accent }: { ink: string; accent: string }) {
  return (
    <svg viewBox="0 0 132 32" width={132} height={32} role="img" aria-label="truetrack">
      <text
        x="66"
        y="23"
        textAnchor="middle"
        fontFamily="Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif"
        fontSize="24"
        fontWeight="750"
        letterSpacing="-0.9"
      >
        <tspan fill={ink}>true</tspan>
        <tspan fill={accent}>track</tspan>
      </text>
    </svg>
  );
}

/**
 * Privy: email / Google sign-in that creates a Solana wallet for people who
 * don't have one, plus Phantom, Solflare, Backpack and other Solana wallets
 * (browser extensions, and their mobile apps on phones).
 *
 * Login methods shown are the ones enabled in the Privy dashboard. Children
 * always render (no mount gate) so Next.js can prerender the pages.
 */
export function WalletProvider({ children }: { children: ReactNode }) {
  const dark = usePrefersDark();
  // Stable config: Privy only sees a new object when light/dark changes.
  const config = useMemo<PrivyClientConfig>(() => {
    const look = CLEAR[dark ? "dark" : "light"];
    return {
      appearance: {
        theme: look.theme,
        accentColor: look.accent,
        logo: <Wordmark ink={look.ink} accent={look.accent} />,
        walletChainType: "solana-only",
        walletList: ["detected_solana_wallets", "phantom", "solflare", "backpack", "jupiter", "wallet_connect_qr_solana"],
        landingHeader: "Connect to truetrack",
        loginMessage: "Sign in with email or Google, or connect a Solana wallet. Nothing is sent without your signature.",
      },
      embeddedWallets: {
        solana: { createOnLogin: "users-without-wallets" },
        ethereum: { createOnLogin: "off" },
      },
      externalWallets: { solana: { connectors: solanaConnectors, chain: "solana:mainnet" } },
      solana: {
        rpcs: SOLANA_RPCS,
      },
    };
  }, [dark]);
  if (!PRIVY_APP_ID) {
    return <WalletContext.Provider value={UNCONFIGURED_WALLET}>{children}</WalletContext.Provider>;
  }
  return (
    <PrivyProvider appId={PRIVY_APP_ID} config={config}>
      <PrivyBridge>{children}</PrivyBridge>
    </PrivyProvider>
  );
}

/** Maps Privy's hooks onto the app's SolanaWallet context. */
function PrivyBridge({ children }: { children: ReactNode }) {
  const { ready, authenticated, user, logout, connectOrCreateWallet } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { signTransaction: privySign } = useSignTransaction();

  // Prefer the wallet the user signed in with; otherwise the first connected one.
  // An external wallet counts as connected without a Privy login: connecting it
  // is one approval in the wallet, with no extra "sign in" message to sign.
  // Wallets that approved this site before reconnect silently on the next visit.
  const primary = user?.wallet?.chainType === "solana" ? user.wallet.address : undefined;
  const wallet = wallets.find((w) => w.address === primary) ?? wallets[0] ?? null;
  const embedded = Boolean(wallet && /privy/i.test(wallet.standardWallet.name));

  const signTransaction = useCallback(
    async (transaction: Uint8Array) => {
      if (!wallet) throw new Error("No wallet connected.");
      const { signedTransaction } = await privySign({
        transaction,
        wallet,
        chain: "solana:mainnet",
        options: { uiOptions: { description: "Swap USDC for a tokenised asset via Jupiter.", buttonText: "Sign swap" } },
      });
      return signedTransaction;
    },
    [wallet, privySign],
  );

  const disconnect = useCallback(async () => {
    try {
      if (wallet && !embedded) await wallet.disconnect();
    } finally {
      if (authenticated) await logout();
    }
  }, [wallet, embedded, authenticated, logout]);

  const value = useMemo<SolanaWallet>(
    () => ({
      configured: true,
      ready: ready && walletsReady,
      address: wallet?.address ?? null,
      walletName: wallet ? (embedded ? "Privy wallet" : wallet.standardWallet.name) : null,
      embedded,
      account: user?.email?.address ?? user?.google?.email ?? null,
      // One modal: pick a wallet (connect, no sign-in message) or sign in with email/Google.
      connect: () => connectOrCreateWallet(),
      disconnect,
      signTransaction,
    }),
    [ready, walletsReady, wallet, embedded, user, connectOrCreateWallet, disconnect, signTransaction],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}
