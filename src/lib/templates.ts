import "server-only";

import { cached } from "@/lib/cache";
import YahooFinance from "yahoo-finance2";

import { getDailyPrices, getSolanaTokenizedAssets } from "./coingecko";
import { estimate, type Estimates } from "./montecarlo";
import type { TokenizedAsset } from "./types";

/**
 * Starting portfolios for the simulator. Each one is produced by a stated rule
 * applied to live data (CoinGecko token prices, volumes and daily history;
 * Yahoo Finance company market caps). No weight is typed in by hand. The only
 * fixed inputs are definitions: which funds track which index, and which
 * companies form the "Magnificent Seven". These are not recommendations.
 */

/** A token must trade at least this much in 24 hours (CoinGecko) to be used. */
export const MIN_VOLUME_USD = 100_000;
/** History requested, and how many daily prices a token needs within it. */
export const HISTORY_DAYS = 365;
export const MIN_HISTORY_DAYS = 240;
/** Most assets in one template (the simulator's limit). */
const MAX_HOLDINGS = 10;
/** Candidates considered by the minimum-variance template. */
const MIN_VAR_UNIVERSE = 20;
/** Largest single weight in the optimised templates. */
const WEIGHT_CAP = 0.25;
/** Funds considered by the risk-parity template. */
const RISK_PARITY_FUNDS = 8;

/**
 * Fund definitions: what an ETF tracks, so templates take one fund per index
 * (SPY and IVV both track the S&P 500). Funds not listed count as their own.
 */
const TRACKS: Record<string, string> = {
  SPY: "S&P 500",
  IVV: "S&P 500",
  VOO: "S&P 500",
  SPLG: "S&P 500",
  QQQ: "Nasdaq-100",
  QQQM: "Nasdaq-100",
  VTI: "US total market",
  ITOT: "US total market",
  IWM: "Russell 2000",
  DIA: "Dow Jones Industrial Average",
  IEFA: "Developed markets ex-US",
  EFA: "Developed markets ex-US",
  SCHF: "Developed markets ex-US",
  IEMG: "Emerging markets",
  EEM: "Emerging markets",
  VT: "Global equities",
  GLD: "Gold",
  IAU: "Gold",
  SGOV: "US Treasury bills",
  BIL: "US Treasury bills",
  SOXX: "Semiconductors",
  SOXQ: "Semiconductors",
};

/** Broad equity indexes, for the broad-market template. */
const BROAD_INDEXES = new Set([
  "S&P 500",
  "Nasdaq-100",
  "US total market",
  "Russell 2000",
  "Dow Jones Industrial Average",
  "Developed markets ex-US",
  "Emerging markets",
  "Global equities",
]);

/** The "Magnificent Seven" US mega-cap tech companies (a fixed, widely used group). */
const MAGNIFICENT_SEVEN = ["AAPL", "MSFT", "GOOGL", "AMZN", "META", "NVDA", "TSLA"];

/** Leveraged and inverse daily-reset funds: unsuitable for buy-and-hold templates. */
const LEVERAGED = /\b(\d(\.\d)?x|ultra(pro)?|bull|bear|inverse)\b/i;

export interface TemplateHolding {
  /** CoinGecko coin id of the token used. */
  id: string;
  symbol: string;
  name: string;
  /** Share of the portfolio, 0..1; holdings sum to 1. */
  weight: number;
}

export interface Template {
  id: "broad-market" | "big-tech" | "lower-volatility" | "risk-parity";
  name: string;
  /** The rule, in plain words, as shown on screen. */
  rule: string;
  /** Which data the rule used, and when. */
  data: string;
  /** Daily-history window, when the rule used one. */
  window: { start: string; end: string; observations: number } | null;
  holdings: TemplateHolding[];
}

export interface TemplatesResult {
  templates: Template[];
  /** Rules that couldn't produce a template right now, with the reason. */
  unavailable: { id: Template["id"]; name: string; reason: string }[];
  thresholds: { minVolumeUsd: number; historyDays: number; minHistoryDays: number };
  builtAt: string;
}

/** One underlying stock or fund, represented by its most traded Solana token. */
interface Candidate {
  token: TokenizedAsset;
  ticker: string;
  /** Index or underlying this represents (one candidate per value). */
  family: string;
}

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Liquid, non-leveraged underlyings: group tokens by underlying, keep the most
 * traded token of each (one issuer per stock), require MIN_VOLUME_USD, then keep
 * one per index family (most traded), sorted by volume.
 */
function candidates(assets: TokenizedAsset[]): Candidate[] {
  // An underlying is leveraged if any of its tokens says so (some token names are just "TQQQ xStock").
  const leveraged = new Set(assets.filter((a) => LEVERAGED.test(a.name)).map((a) => a.rwaId ?? a.id));
  const byUnderlying = new Map<string, TokenizedAsset>();
  for (const a of assets) {
    const key = a.rwaId ?? a.id;
    if (a.price == null || a.privateCompany || !a.ticker || leveraged.has(key)) continue;
    const best = byUnderlying.get(key);
    if (!best || (a.volume24h ?? 0) > (best.volume24h ?? 0)) byUnderlying.set(key, a);
  }
  const byFamily = new Map<string, Candidate>();
  for (const token of byUnderlying.values()) {
    if ((token.volume24h ?? 0) < MIN_VOLUME_USD) continue;
    const ticker = token.ticker!.toUpperCase();
    const family = TRACKS[ticker] ?? ticker;
    const best = byFamily.get(family);
    if (!best || (token.volume24h ?? 0) > (best.token.volume24h ?? 0)) byFamily.set(family, { token, ticker, family });
  }
  return [...byFamily.values()].sort((a, b) => (b.token.volume24h ?? 0) - (a.token.volume24h ?? 0));
}

/** Weights rounded to whole percents that still sum to 100 (largest remainder). */
function toPercents(weights: number[]): number[] {
  const total = weights.reduce((s, w) => s + w, 0);
  const raw = weights.map((w) => (w / total) * 100);
  const floor = raw.map(Math.floor);
  let left = 100 - floor.reduce((s, v) => s + v, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    floor[i]++;
    left--;
  }
  return floor.map((p) => p / 100);
}

function holdingsOf(list: Candidate[], weights: number[]): TemplateHolding[] {
  const pct = toPercents(weights);
  return list
    .map((c, i) => ({ id: c.token.id, symbol: c.token.symbol, name: c.token.name, weight: pct[i] }))
    .filter((h) => h.weight > 0)
    .sort((a, b) => b.weight - a.weight);
}

/** Scales weights to sum 1 with none above `cap`, handing any excess to the uncapped ones. */
function capWeights(weights: number[], cap: number): number[] {
  let w = weights.map((v) => Math.max(0, v));
  for (let round = 0; round < w.length; round++) {
    const total = w.reduce((s, v) => s + v, 0);
    w = w.map((v) => v / total);
    if (w.every((v) => v <= cap + 1e-12)) break;
    const capped = w.map((v) => v >= cap);
    const free = w.reduce((s, v, i) => (capped[i] ? s : s + v), 0);
    const room = 1 - cap * capped.filter(Boolean).length;
    w = w.map((v, i) => (capped[i] ? cap : free > 0 ? (v / free) * room : 0));
  }
  return w;
}

/** Projection onto { w : 0 ≤ w_i ≤ cap, Σw = 1 } by bisection on the shift. */
function projectCappedSimplex(v: number[], cap: number): number[] {
  let lo = Math.min(...v) - 1;
  let hi = Math.max(...v);
  for (let k = 0; k < 100; k++) {
    const mid = (lo + hi) / 2;
    const s = v.reduce((sum, x) => sum + Math.min(cap, Math.max(0, x - mid)), 0);
    if (s > 1) lo = mid;
    else hi = mid;
  }
  return v.map((x) => Math.min(cap, Math.max(0, x - hi)));
}

/** Long-only minimum-variance weights with a cap, by projected gradient descent. */
function minVariance(cov: number[][], cap: number): number[] {
  const n = cov.length;
  // Step 1/L, with L bounded by the largest absolute row sum (≥ the top eigenvalue).
  const L = Math.max(...cov.map((row) => row.reduce((s, x) => s + Math.abs(x), 0))) * 2;
  let w = projectCappedSimplex(new Array(n).fill(1 / n), cap);
  for (let it = 0; it < 20_000; it++) {
    const grad = cov.map((row) => 2 * row.reduce((s, x, j) => s + x * w[j], 0));
    const next = projectCappedSimplex(
      w.map((x, i) => x - grad[i] / L),
      cap,
    );
    const moved = next.reduce((s, x, i) => s + Math.abs(x - w[i]), 0);
    w = next;
    if (moved < 1e-10) break;
  }
  return w;
}

/** Daily history for each candidate; drops those with fewer than MIN_HISTORY_DAYS prices. */
async function withHistory(list: Candidate[]): Promise<{ kept: Candidate[]; estimates: Estimates } | null> {
  const series: { c: Candidate; points: { t: number; price: number }[] }[] = [];
  for (const c of list) {
    // Sequential, like /api/history: keeps within CoinGecko's rate limit. Cached for an hour.
    const points = await getDailyPrices(c.token.id, HISTORY_DAYS).catch(() => null);
    if (points && points.length >= MIN_HISTORY_DAYS) series.push({ c, points });
  }
  if (series.length < 2) return null;
  return {
    kept: series.map((s) => s.c),
    estimates: estimate(series.map((s) => ({ id: s.c.token.id, points: s.points }))),
  };
}

const windowOf = (e: Estimates) => ({ start: isoDay(e.start), end: isoDay(e.end), observations: e.observations });

type Built = Template | { unavailable: string };

function broadMarket(pool: Candidate[], asOf: string): Built {
  const picks = pool.filter((c) => BROAD_INDEXES.has(TRACKS[c.ticker] ?? "")).slice(0, MAX_HOLDINGS);
  if (picks.length < 2) return { unavailable: "fewer than two broad-index funds meet the liquidity threshold" };
  return {
    id: "broad-market",
    name: "Broad market",
    rule: `One fund per broad equity index (S&P 500, Nasdaq-100, US total market, Russell 2000, Dow, developed and emerging markets, global), using the most traded Solana token of the most traded fund, among those with at least $${(MIN_VOLUME_USD / 1000).toFixed(0)}k 24h volume. Equal weights.`,
    data: `CoinGecko 24h volume as of ${asOf}. Indexes included: ${picks.map((c) => `${TRACKS[c.ticker]} (${c.ticker})`).join(", ")}.`,
    window: null,
    holdings: holdingsOf(
      picks,
      picks.map(() => 1),
    ),
  };
}

const yahoo = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

async function marketCaps(tickers: string[]): Promise<Map<string, number>> {
  const quotes = (await yahoo.quote(tickers, {}, { validateResult: false })) as
    | { symbol: string; marketCap?: number }[]
    | { symbol: string; marketCap?: number };
  const out = new Map<string, number>();
  for (const q of Array.isArray(quotes) ? quotes : [quotes]) {
    if (typeof q.marketCap === "number" && q.marketCap > 0) out.set(q.symbol.toUpperCase(), q.marketCap);
  }
  return out;
}

async function bigTech(pool: Candidate[], asOf: string): Promise<Built> {
  const picks = MAGNIFICENT_SEVEN.flatMap((t) => pool.filter((c) => c.ticker === t));
  if (picks.length < 3) return { unavailable: "fewer than three of the companies meet the liquidity threshold" };
  let caps: Map<string, number>;
  try {
    caps = await marketCaps(picks.map((c) => c.ticker));
  } catch {
    return { unavailable: "company market caps from Yahoo Finance are unavailable right now" };
  }
  const priced = picks.filter((c) => caps.has(c.ticker));
  if (priced.length < 3) return { unavailable: "Yahoo Finance returned too few market caps" };
  const weights = capWeights(
    priced.map((c) => caps.get(c.ticker)!),
    WEIGHT_CAP,
  );
  const total = priced.reduce((s, c) => s + caps.get(c.ticker)!, 0);
  return {
    id: "big-tech",
    name: "Big Tech",
    rule: `The "Magnificent Seven" (Apple, Microsoft, Alphabet, Amazon, Meta, Nvidia, Tesla), each through its most traded Solana token with at least $${(MIN_VOLUME_USD / 1000).toFixed(0)}k 24h volume, weighted by the company's market cap, no company above ${WEIGHT_CAP * 100}%.`,
    data: `Company market caps from Yahoo Finance (together $${(total / 1e12).toFixed(1)} trillion) and token volumes from CoinGecko, as of ${asOf}.`,
    window: null,
    holdings: holdingsOf(priced, weights),
  };
}

async function lowerVolatility(pool: Candidate[]): Promise<Built> {
  const h = await withHistory(pool.slice(0, MIN_VAR_UNIVERSE));
  if (!h || h.kept.length < 5) return { unavailable: "too few liquid assets have enough price history" };
  let { kept, estimates } = h;
  let w = minVariance(estimates.covDaily!, WEIGHT_CAP);
  // Keep at most 10 holdings (the simulator's limit), then re-optimise over those.
  const order = w.map((x, i) => [x, i] as const).sort((a, b) => b[0] - a[0]);
  const keep = order.filter(([x], k) => x > 0.005 && k < MAX_HOLDINGS).map(([, i]) => i);
  if (keep.length < kept.length) {
    kept = keep.map((i) => kept[i]);
    const sub = (m: number[][]) => keep.map((i) => keep.map((j) => m[i][j]));
    estimates = { ...estimates, covDaily: sub(estimates.covDaily!) };
    w = minVariance(estimates.covDaily!, Math.max(WEIGHT_CAP, 1 / kept.length));
  }
  return {
    id: "lower-volatility",
    name: "Lower volatility",
    rule: `Long-only minimum-variance weights, no asset above ${WEIGHT_CAP * 100}%, over the ${MIN_VAR_UNIVERSE} most traded stocks and funds (one token per stock, one fund per index, at least $${(MIN_VOLUME_USD / 1000).toFixed(0)}k 24h volume, no leveraged or inverse funds, at least ${MIN_HISTORY_DAYS} daily prices in the last ${HISTORY_DAYS} days). At most ${MAX_HOLDINGS} holdings.`,
    data: `Covariance of daily log returns from CoinGecko daily prices, the same data the simulator uses.`,
    window: windowOf(h.estimates),
    holdings: holdingsOf(kept, w),
  };
}

async function riskParity(pool: Candidate[]): Promise<Built> {
  const funds = pool.filter((c) => c.token.kind === "etf").slice(0, RISK_PARITY_FUNDS);
  const h = await withHistory(funds);
  if (!h || h.kept.length < 3) return { unavailable: "too few liquid funds have enough price history" };
  const vol = h.estimates.annualVol;
  const weights = capWeights(
    vol.map((v) => (v > 0 ? 1 / v : 0)),
    WEIGHT_CAP,
  );
  return {
    id: "risk-parity",
    name: "Diversified risk parity",
    rule: `Inverse-volatility weights (each fund's weight proportional to 1 ÷ its volatility), no fund above ${WEIGHT_CAP * 100}%, across the ${RISK_PARITY_FUNDS} most traded funds (one per index or asset class, at least $${(MIN_VOLUME_USD / 1000).toFixed(0)}k 24h volume, no leveraged or inverse funds, at least ${MIN_HISTORY_DAYS} daily prices in the last ${HISTORY_DAYS} days).`,
    data: `Volatility of daily log returns from CoinGecko daily prices. Funds: ${h.kept.map((c) => `${c.ticker} (${TRACKS[c.ticker] ?? c.token.name.replace(/\s*\(.*\)$/, "")})`).join(", ")}.`,
    window: windowOf(h.estimates),
    holdings: holdingsOf(h.kept, weights),
  };
}

/** All templates, rebuilt at most hourly. */
async function getTemplatesUncached(): Promise<TemplatesResult> {

  const assets = await getSolanaTokenizedAssets();
  const pool = candidates(assets);
  const asOf = new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const names: Record<Template["id"], string> = {
    "broad-market": "Broad market",
    "big-tech": "Big Tech",
    "lower-volatility": "Lower volatility",
    "risk-parity": "Diversified risk parity",
  };
  const built: [Template["id"], Built][] = [
    ["broad-market", broadMarket(pool, asOf)],
    ["big-tech", await bigTech(pool, asOf)],
    ["lower-volatility", await lowerVolatility(pool)],
    ["risk-parity", await riskParity(pool)],
  ];
  return {
    templates: built.flatMap(([, b]) => ("unavailable" in b ? [] : [b])),
    unavailable: built.flatMap(([id, b]) => ("unavailable" in b ? [{ id, name: names[id], reason: b.unavailable }] : [])),
    thresholds: { minVolumeUsd: MIN_VOLUME_USD, historyDays: HISTORY_DAYS, minHistoryDays: MIN_HISTORY_DAYS },
    builtAt: new Date().toISOString(),
  };
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
export const getTemplates = cached(getTemplatesUncached, "getTemplates", 3600);
