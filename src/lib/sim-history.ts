import "server-only";

import { cached } from "@/lib/cache";
import YahooFinance from "yahoo-finance2";

import { getSnapshot, type Row } from "@/app/_data/snapshot";

import { getDailyPrices } from "./coingecko";

/**
 * Which price history the simulator fits for each asset.
 *
 * A token that tracks its real stock is fitted on the stock's own daily
 * history (up to 10 years of split- and dividend-adjusted closes, Yahoo
 * Finance): far more data than the token's few months. A token "tracks" when
 * its price is within TRACK_MAX_GAP_PCT of the real price now AND its weekly
 * returns correlate with the stock's at least TRACK_MIN_WEEKLY_CORR over at
 * least TRACK_MIN_WEEKS weeks of overlap. Anything else (price on a different
 * basis, private company, no ticker, wide gap, low correlation) uses the
 * token's own CoinGecko prices.
 */

export const STOCK_HISTORY_YEARS = 10;
export const TRACK_MAX_GAP_PCT = 2;
export const TRACK_MIN_WEEKLY_CORR = 0.8;
export const TRACK_MIN_WEEKS = 12;
/** Token history requested, in days. */
const TOKEN_DAYS = 365;

export type HistoryBasis = "stock" | "token";

export interface AssetHistory {
  /** CoinGecko coin id of the token. */
  id: string;
  symbol: string;
  ticker: string | null;
  basis: HistoryBasis;
  /** Why this history was chosen, in plain words. */
  reason: string;
  source: string;
  /** 252 for stock trading days, 365 for tokens (they trade every day). */
  periodsPerYear: 252 | 365;
  /** UTC midnight of each date (ms) and the (adjusted) close. */
  points: { t: number; price: number }[];
  tracking: { gapPct: number | null; weeklyCorr: number | null; weeks: number };
}

const yahoo = new YahooFinance({ suppressNotices: ["yahooSurvey"] });
const DAY = 86_400_000;
const utcDay = (t: number) => Math.floor(t / DAY) * DAY;

/** Split- and dividend-adjusted daily closes of a US ticker, up to `years` back. Cached for 12 hours. */
async function stockDailyUncached(ticker: string, years: number): Promise<{ t: number; price: number }[] | null> {
  try {
    const period1 = new Date(Date.now() - years * 365.25 * DAY);
    const chart = (await yahoo.chart(ticker, { period1, interval: "1d" }, { validateResult: false })) as {
      quotes: { date: Date | number; adjclose?: number | null; close?: number | null }[];
    };
    const points = chart.quotes
      .map((q) => ({
        // Yahoo stamps US daily bars at the session open in UTC; key them by their calendar date.
        t: Date.UTC(...ymd(q.date)),
        price: typeof q.adjclose === "number" ? q.adjclose : (q.close ?? NaN),
      }))
      .filter((p) => Number.isFinite(p.price) && p.price > 0);
    return points.length >= 60 ? points : null;
  } catch {
    return null;
  }
}

function ymd(d: Date | number): [number, number, number] {
  const date = d instanceof Date ? d : new Date(d * 1000);
  // New York calendar date of the bar.
  const [y, m, day] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(date).split("-").map(Number);
  return [y, m - 1, day];
}

/**
 * Correlation of weekly log returns of a stock (`a`, closes keyed by trading date)
 * and its token (`b`, CoinGecko daily points). CoinGecko's point at 00:00 UTC of
 * day D+1 is the token's price at about 7 pm New York on day D, so it is matched
 * with the stock's close on day D (shifting it back one day). Weeks end on their
 * last common date.
 */
function weeklyCorrelation(a: { t: number; price: number }[], b: { t: number; price: number }[]) {
  const bByDay = new Map(b.map((p) => [utcDay(p.t) - DAY, p.price]));
  const common = a.filter((p) => bByDay.has(utcDay(p.t)));
  // Last common date of each ISO week (weeks keyed by the Monday).
  const weeks = new Map<number, { t: number; a: number; b: number }>();
  for (const p of common) {
    const d = utcDay(p.t);
    const monday = d - ((new Date(d).getUTCDay() + 6) % 7) * DAY;
    weeks.set(monday, { t: d, a: p.price, b: bByDay.get(d)! });
  }
  const w = [...weeks.values()].sort((x, y) => x.t - y.t);
  const ra: number[] = [];
  const rb: number[] = [];
  for (let k = 1; k < w.length; k++) {
    ra.push(Math.log(w[k].a / w[k - 1].a));
    rb.push(Math.log(w[k].b / w[k - 1].b));
  }
  const n = ra.length;
  if (n < 3) return { corr: null, weeks: n };
  const ma = ra.reduce((s, x) => s + x, 0) / n;
  const mb = rb.reduce((s, x) => s + x, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let k = 0; k < n; k++) {
    sab += (ra[k] - ma) * (rb[k] - mb);
    saa += (ra[k] - ma) ** 2;
    sbb += (rb[k] - mb) ** 2;
  }
  return { corr: saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null, weeks: n };
}

async function historyFor(row: Row, mode: "auto" | "token", tokenDays: number): Promise<AssetHistory | null> {
  const token = await getDailyPrices(row.id, mode === "auto" ? TOKEN_DAYS : tokenDays);
  const base = { id: row.id, symbol: row.symbol, ticker: row.ticker };
  const tokenHistory = (reason: string, tracking: AssetHistory["tracking"]): AssetHistory | null =>
    token
      ? {
          ...base,
          basis: "token",
          reason,
          source: "CoinGecko daily prices of the token",
          periodsPerYear: 365,
          points: mode === "auto" ? token : token.slice(-tokenDays - 1),
          tracking,
        }
      : null;
  const noTracking = { gapPct: row.gapPct, weeklyCorr: null, weeks: 0 };

  if (mode === "token") return tokenHistory("Token prices only (chosen in Advanced)", noTracking);
  if (row.privateCompany) return tokenHistory("Private company: no public stock history", noTracking);
  if (!row.ticker) return tokenHistory("No public stock mapped to this token", noTracking);
  if (row.basisDiffers) return tokenHistory("Token isn't priced per one share of the stock", noTracking);
  if (row.gapPct == null) return tokenHistory("No real stock price to compare with right now", noTracking);
  if (Math.abs(row.gapPct) > TRACK_MAX_GAP_PCT) {
    return tokenHistory(`Token is ${row.gapPct.toFixed(1)}% from the real price (over ${TRACK_MAX_GAP_PCT}%)`, noTracking);
  }
  const stock = await stockDaily(row.ticker, STOCK_HISTORY_YEARS);
  if (!stock) return tokenHistory(`No daily history for ${row.ticker} from Yahoo Finance right now`, noTracking);
  const { corr, weeks } = token ? weeklyCorrelation(stock, token) : { corr: null, weeks: 0 };
  const tracking = { gapPct: row.gapPct, weeklyCorr: corr, weeks };
  if (weeks < TRACK_MIN_WEEKS || corr == null) {
    return tokenHistory(`Too little overlap to check tracking (${weeks} weeks; needs ${TRACK_MIN_WEEKS})`, tracking);
  }
  if (corr < TRACK_MIN_WEEKLY_CORR) {
    return tokenHistory(`Weekly moves correlate ${corr.toFixed(2)} with ${row.ticker} (needs ${TRACK_MIN_WEEKLY_CORR})`, tracking);
  }
  return {
    ...base,
    basis: "stock",
    reason: `Tracks ${row.ticker}: ${row.gapPct >= 0 ? "+" : ""}${row.gapPct.toFixed(2)}% from the real price, weekly correlation ${corr.toFixed(2)} over ${weeks} weeks`,
    source: "Yahoo Finance daily closes, adjusted for splits and dividends",
    periodsPerYear: 252,
    points: stock,
    tracking,
  };
}

/** Histories for the given tokens, in the same order; unknown ids are skipped. */
export async function getSimHistories(ids: string[], mode: "auto" | "token", tokenDays: number): Promise<AssetHistory[]> {
  const snap = await getSnapshot();
  const byId = new Map(snap.rows.map((r) => [r.id, r]));
  const out: AssetHistory[] = [];
  // Sequential: keeps CoinGecko and Yahoo calls gentle (all cached after the first run).
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) continue;
    const h = await historyFor(row, mode, tokenDays);
    if (h) out.push(h);
  }
  return out;
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
const stockDaily = cached(stockDailyUncached, "stockDaily", 43_200);
