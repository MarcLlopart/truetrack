/** Shared Solana constants and checks, safe for both server and browser code. */

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;

/** Solana mainnet as a CAIP-2 chain id. */
export const SOLANA_MAINNET_CAIP2 = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Cheap shape check for a base58 Solana address (wallet or mint). */
export function looksLikeSolanaAddress(value: string | null | undefined): value is string {
  return typeof value === "string" && BASE58.test(value);
}

export function solscanAccountUrl(address: string): string {
  return `https://solscan.io/account/${address}`;
}

export function solscanTokenUrl(mint: string): string {
  return `https://solscan.io/token/${mint}`;
}

export function solscanTxUrl(signature: string): string {
  return `https://solscan.io/tx/${signature}`;
}
