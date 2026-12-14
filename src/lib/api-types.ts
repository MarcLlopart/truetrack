import type { TokenizedAsset } from "./types";

/** Response shapes of the wallet, where-to-buy, history and swap routes. */

export interface WalletHolding {
  asset: TokenizedAsset;
  amount: number;
  /** amount × Coingecko USD price; null when Coingecko has no price. */
  valueUsd: number | null;
  program: "token" | "token-2022";
}

export interface WalletHoldingsResponse {
  owner: string;
  holdings: WalletHolding[];
  totalValueUsd: number;
  usdc: number;
  sol: number;
  /** Other SPL tokens in the wallet that are not tokenised stocks/ETFs. */
  otherTokenCount: number;
  rpc: "custom" | "public";
  attribution: string;
  fetchedAt: string;
}

export interface Venue {
  market: string;
  marketId: string;
  /** "solana-dex" when the pair is quoted by Solana mint addresses, else "exchange". */
  type: "solana-dex" | "exchange";
  pair: string;
  priceUsd: number | null;
  volume24hUsd: number | null;
  spreadPct: number | null;
  trustScore: string | null;
  tradeUrl: string;
}

export interface WhereToBuyResponse {
  id: string;
  mint: string;
  issuer: {
    name: string;
    url: string;
    assetUrl: string | null;
    restrictions: string;
    restrictionsSource: string;
  } | null;
  /** Solana DEX pools and exchanges from Coingecko tickers, by 24h volume. */
  venues: Venue[];
  solscanUrl: string;
  coingeckoUrl: string;
  attribution: string;
}

export interface DailyPrice {
  /** UTC midnight of the day, in ms. */
  t: number;
  price: number;
}

export interface HistoryResponse {
  days: number;
  series: { id: string; points: DailyPrice[] }[];
  source: string;
  attribution: string;
}

export interface SwapOrderResponse {
  requestId: string;
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  slippageBps: number;
  priceImpact?: number;
  feeBps?: number;
  inUsdValue?: number;
  outUsdValue?: number;
  router?: string;
  transaction: string | null;
  errorCode?: number;
  errorMessage?: string;
  outputDecimals: number;
}

export interface SwapExecuteResponse {
  status: "Success" | "Failed";
  signature?: string;
  code: number;
  error?: string;
  totalInputAmount?: string;
  totalOutputAmount?: string;
}

export type TokenCandle = {
  /** Unix seconds at the close of the candle, UTC. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

export type CandleHistory = { candles: TokenCandle[]; hours: number };
