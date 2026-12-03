import "server-only";

import type { ActionError } from "@solana/actions-spec";

import { getCoinMarket, getSolanaRwaTokens, type CoinMarketSnapshot, type SolanaRwaToken } from "./coingecko";
import { IEX_ATTRIBUTION, usesIex } from "@/components/ui/attribution";

import { issuerInfo } from "./issuers";
import { compareToReal, getReferencePrices, referenceForRwa, type RealComparison, type ReferencePrice } from "./reference";

/**
 * Solana Actions (Blinks) helpers. Spec: @solana/actions-spec 2.4
 * (https://solana.com/docs/advanced/actions). Implemented without
 * @solana/actions, which pins the legacy @solana/web3.js v1.
 */

/** Solana mainnet, as a CAIP-2 chain id (the X-Blockchain-Ids value). */
export const SOLANA_MAINNET_CHAIN = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
export const ACTION_VERSION = "2.4";

/**
 * Headers every Action endpoint and actions.json must send. Origin "*" is
 * required by the spec (Blink clients call cross-site) and is set only on
 * these routes.
 */
export const ACTIONS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "Content-Type": "application/json",
  "X-Action-Version": ACTION_VERSION,
  "X-Blockchain-Ids": SOLANA_MAINNET_CHAIN,
};

export function actionJson(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { ...ACTIONS_HEADERS, ...init.headers },
  });
}

/** A spec ActionError: shown to the user by the Blink client. */
export function actionError(message: string, status = 400): Response {
  const body: ActionError = { message };
  return actionJson(body, { status, headers: { "cache-control": "no-store" } });
}

export function actionOptions(): Response {
  return new Response(null, { status: 204, headers: ACTIONS_HEADERS });
}

// ---------------------------------------------------------------- asset data

export interface AssetBlinkData {
  token: SolanaRwaToken;
  market: CoinMarketSnapshot | null;
  /** Yahoo ticker of the real stock/ETF; null for private companies or unknown listings. */
  ticker: string | null;
  privateCompany: boolean;
  real: ReferencePrice | null;
  comparison: RealComparison;
  issuer: ReturnType<typeof issuerInfo>;
}

const withTimeout = <T,>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

/**
 * Everything an asset Blink shows, fast enough for a Blink GET: the token from
 * the RWA index (no network), its Coingecko price, and the real price from
 * Yahoo Finance (given up after 3.5 s; the Blink then says it's unavailable).
 */
export async function getAssetBlinkData(coinId: string): Promise<AssetBlinkData | null> {
  const index = await getSolanaRwaTokens();
  const token = index.tokens.find((t) => t.coinId === coinId);
  if (!token) return null;

  const mapping = referenceForRwa(token.rwa);
  const ticker = mapping?.kind === "listed" ? mapping.ticker : null;
  const [market, prices] = await Promise.all([
    getCoinMarket(coinId),
    ticker ? withTimeout(getReferencePrices([ticker]), 3500, new Map<string, ReferencePrice>()) : Promise.resolve(null),
  ]);
  const real = ticker ? (prices?.get(ticker.toUpperCase()) ?? null) : null;
  return {
    token,
    market,
    ticker,
    privateCompany: mapping?.kind === "private",
    real,
    comparison: compareToReal(market?.price, real?.price),
    issuer: issuerInfo(token.issuer),
  };
}

export const fmtUsd = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v)
    ? "n/a"
    : v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: v >= 100 ? 2 : 4 });

export const fmtPct = (v: number, digits = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(digits)}%`;

/** One line on token vs real price, from real data only. */
export function gapLine(d: AssetBlinkData): string {
  if (d.privateCompany) return "Private company: no public share price to compare with.";
  if (!d.ticker) return "No public listing mapped for this token, so no real-price comparison.";
  if (!d.real) return `Real ${d.ticker} price unavailable right now.`;
  const session = d.real.session === "regular" ? "" : ` ${d.real.session === "pre" ? "pre-market" : "after hours"}`;
  // Name the provider actually used; IEX data must carry IEX's attribution.
  const credit = usesIex(d.real.source) ? `${d.real.source}, ${IEX_ATTRIBUTION}` : d.real.source;
  const realText = `Real ${d.ticker}: ${fmtUsd(d.real.price)}${session}. Source: ${credit}.`;
  if (d.comparison.status === "gap") {
    const g = d.comparison.gapPct;
    return `${realText} Token is ${Math.abs(g).toFixed(2)}% ${g >= 0 ? "above" : "below"} the real price.`;
  }
  if (d.comparison.status === "basis-differs") {
    return `${realText} The token isn't priced per one share, so no gap is shown.`;
  }
  return realText;
}
