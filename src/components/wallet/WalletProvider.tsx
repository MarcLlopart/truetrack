"use client";

import { createSolanaRpc, createSolanaRpcSubscriptions, getBase58Decoder } from "@solana/kit";
import { PrivyProvider, useDepositFunds, usePrivy, type PrivyClientConfig } from "@privy-io/react-auth";
import {
  toSolanaWalletConnectors,
  useSignAndSendTransaction,
  useSignTransaction,
  useWallets,
} from "@privy-io/react-auth/solana";
import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from "react";

import { SOLANA_MAINNET_CAIP2 } from "@/lib/addresses";

import { UNCONFIGURED_WALLET, WalletContext, type ConnectedWalletInfo, type SolanaWallet } from "./wallet-context";

/** Public Privy app ID (not a secret). Without it the app still works read-only. */
const PRIVY_APP_ID = process.env.NEXT_PUBLIC_PRIVY_APP_ID?.trim() ?? "";
// Wallet sign-in and Privy funding are configured independently.
const PRIVY_FUNDING_ENABLED = process.env.NEXT_PUBLIC_PRIVY_FUNDING_ENABLED === "true";

const solanaConnectors = toSolanaWalletConnectors({ shouldAutoConnect: true });

/**
 * Reown (WalletConnect) project ID for the desktop QR option. Public. Without it
 * Privy falls back to its own shared project ID, which works but is shared by
 * every Privy app; set ours for production.
 */
const WALLETCONNECT_PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || undefined;

const isPrivyWallet = (name: string) => /privy/i.test(name);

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
      ...(WALLETCONNECT_PROJECT_ID ? { walletConnectCloudProjectId: WALLETCONNECT_PROJECT_ID } : {}),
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
  const { ready, authenticated, user, logout, connectOrCreateWallet, connectWallet } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { signTransaction: privySign } = useSignTransaction();
  const { signAndSendTransaction: privySignAndSend } = useSignAndSendTransaction();
  const { depositFunds } = useDepositFunds();

  const fundWithPrivy = useCallback(
    async (to: string) => {
      // USDC on Solana into `to`; Privy offers whichever methods the dashboard enables.
      await depositFunds({
        destination: { asset: "usdc", chain: SOLANA_MAINNET_CAIP2, wallet: to },
        fiat: { defaultAmount: "50" },
        crypto: {},
      });
    },
    [depositFunds],
  );

  // Prefer the wallet the user signed in with; otherwise the first connected one.
  // An external wallet counts as connected without a Privy login: connecting it
  // is one approval in the wallet, with no extra "sign in" message to sign.
  // Wallets that approved this site before reconnect silently on the next visit.
  const primary = user?.wallet?.chainType === "solana" ? user.wallet.address : undefined;
  const wallet = wallets.find((w) => w.address === primary) ?? wallets[0] ?? null;
  const embedded = Boolean(wallet && isPrivyWallet(wallet.standardWallet.name));

  const walletInfos = useMemo<ConnectedWalletInfo[]>(
    () =>
      wallets.map((w) => ({
        address: w.address,
        name: isPrivyWallet(w.standardWallet.name) ? "Privy wallet" : w.standardWallet.name,
        embedded: isPrivyWallet(w.standardWallet.name),
      })),
    [wallets],
  );

  const signAndSendWith = useCallback(
    async (from: string, transaction: Uint8Array) => {
      const w = wallets.find((x) => x.address === from);
      if (!w) throw new Error("That wallet is not connected.");
      const { signature } = await privySignAndSend({
        transaction,
        wallet: w,
        chain: "solana:mainnet",
        options: { uiOptions: { description: "Transfer to your truetrack wallet.", buttonText: "Send" } },
      });
      return getBase58Decoder().decode(signature);
    },
    [wallets, privySignAndSend],
  );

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
      wallets: walletInfos,
      // Connect an extra wallet (e.g. Phantom to fund the Privy wallet) without signing in again.
      connectExternal: () => connectWallet({ walletChainType: "solana-only" }),
      signAndSendWith,
      fundWithPrivy: PRIVY_FUNDING_ENABLED ? fundWithPrivy : null,
    }),
    [
      ready,
      walletsReady,
      wallet,
      embedded,
      user,
      connectOrCreateWallet,
      connectWallet,
      disconnect,
      signTransaction,
      walletInfos,
      signAndSendWith,
      fundWithPrivy,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}
