"use client";

import { createContext, useContext } from "react";

/**
 * The app's view of the connected Solana wallet. Components use this hook only,
 * so the wallet SDK (Privy today) stays behind src/components/wallet/WalletProvider.
 */
export interface SolanaWallet {
  /** False when NEXT_PUBLIC_PRIVY_APP_ID is not set: connecting is unavailable. */
  configured: boolean;
  /** The SDK has finished loading and restoring any session. */
  ready: boolean;
  /** Connected wallet address, or null. */
  address: string | null;
  /** Display name, e.g. "Phantom" or "Privy wallet" for an email/Google login. */
  walletName: string | null;
  /** True for a wallet Privy created for an email or social login. */
  embedded: boolean;
  /** How the user signed in, e.g. an email address, for display. */
  account: string | null;
  /** Opens the sign-in / wallet picker modal. */
  connect: () => void;
  disconnect: () => Promise<void>;
  /** Asks the wallet to sign a serialized transaction; the wallet shows it to the user first. */
  signTransaction: (transaction: Uint8Array) => Promise<Uint8Array>;
  /** Every wallet connected in this session (e.g. the Privy wallet plus Phantom). */
  wallets: ConnectedWalletInfo[];
  /** Opens the wallet picker to connect an extra external wallet (Phantom, Solflare, …) without changing the sign-in. */
  connectExternal: () => void;
  /**
   * Asks the wallet at `from` to sign and send a serialized transaction. The wallet
   * shows it to the user first; returns the base58 signature.
   */
  signAndSendWith: (from: string, transaction: Uint8Array) => Promise<string>;
  /**
   * Privy's funding modal (card / bank on-ramp, or crypto from another chain or an
   * exchange) paying USDC on Solana into `to`. Null when Privy isn't configured.
   * Rejects when the user closes it or the method isn't enabled for the app.
   */
  fundWithPrivy: ((to: string) => Promise<void>) | null;
}

export interface ConnectedWalletInfo {
  address: string;
  name: string;
  embedded: boolean;
}

const notConnected = async (): Promise<never> => {
  throw new Error("No wallet connected.");
};

export const UNCONFIGURED_WALLET: SolanaWallet = {
  configured: false,
  ready: true,
  address: null,
  walletName: null,
  embedded: false,
  account: null,
  connect: () => {},
  disconnect: async () => {},
  signTransaction: notConnected,
  wallets: [],
  connectExternal: () => {},
  signAndSendWith: notConnected,
  fundWithPrivy: null,
};

export const WalletContext = createContext<SolanaWallet>(UNCONFIGURED_WALLET);

export function useWallet(): SolanaWallet {
  return useContext(WalletContext);
}
