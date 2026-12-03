import "server-only";

import { COINGECKO_ATTRIBUTION, getRwa, getRwaChart } from "./coingecko";
import {
  computeGapPercent,
  getRealIntraday,
  referenceForRwa,
  type RealBar,
  type Session,
  type SessionPeriod,
} from "./reference";

/**
 * "Closed-market drift": an RWA's hourly tokenised price (Coingecko) next to
 * the real price of the underlying (Yahoo Finance), with each hour marked by
 * US market session. The gap is only computed where a real price exists for
 * that moment; closed hours get no real price and no gap.
 */

export type DriftPoint = {
  /** ISO 8601 time of the Coingecko point. */
  t: string;
  /** Tokenised price, USD (Coingecko, aggregated over the RWA's tokens). */
  tokenPrice: number;
  /**
   * Session of the underlying's exchange at `t`; "closed" outside pre, regular
   * and post market; null when there is no listing to take sessions from.
   */
  session: Session | "closed" | null;
  /** True during the regular session; null when unknown. */
  marketOpen: boolean | null;
  /** Real price at `t`: the close of the latest Yahoo bar that ended within one bar length of `t`. */
  realPrice: number | null;
  /** When `realPrice` was set (end of its bar), ISO 8601. */
  realAsOf: string | null;
  /** (token - real) / real, in percent. Null whenever `realPrice` is null. */
  gapPct: number | null;
};

export type DriftResponse = {
  rwa: { id: string; symbol: string; name: string };
  /** Yahoo ticker of the underlying; null for private companies or unknown listings. */
  ticker: string | null;
  privateCompany: boolean;
  /** Why there is no real price at all, when that is the case. */
  note: string | null;
  days: number;
  realInterval: "30m" | "1h" | null;
  points: DriftPoint[];
  /** Exchange sessions (pre/regular/post) in the window, ISO 8601. */
  sessions: { session: Session; start: string; end: string }[];
  summary: {
    points: number;
    withGap: number;
    /** Mean gap in each session; null when no point had a gap there. */
    meanGapPct: Record<Session, number | null>;
  };
  sources: { token: string; real: string | null };
  attribution: string;
  fetchedAt: string;
};

/** Coingecko gives hourly points for up to 100 days. */
export const MAX_DRIFT_DAYS = 100;

const iso = (ms: number) => new Date(ms).toISOString();

function sessionAt(t: number, sessions: SessionPeriod[]): Session | "closed" {
  // Ends are inclusive so the closing print (e.g. 16:00 ET) belongs to its session.
  // Where two touch (regular ends as post starts), the later session wins.
  let found: Session | "closed" = "closed";
  for (const s of sessions) if (t >= s.start && t <= s.end) found = s.session;
  return found;
}

/** Latest bar that ended at or before `t`, if it ended no more than `maxAgeMs` earlier. */
function realAt(t: number, bars: RealBar[], maxAgeMs: number): RealBar | null {
  // bars are in time order; binary search for the last bar with end <= t.
  let lo = 0;
  let hi = bars.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].end <= t) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best < 0) return null;
  const bar = bars[best];
  return t - bar.end <= maxAgeMs ? bar : null;
}

/** Null when Coingecko has no RWA with this id. */
export async function getClosedMarketDrift(rwaId: string, days: number): Promise<DriftResponse | null> {
  const window = Math.min(Math.max(Math.round(days), 1), MAX_DRIFT_DAYS);
  const [rwa, chart] = await Promise.all([getRwa(rwaId), getRwaChart(rwaId, window, "hourly")]);
  if (!rwa || !chart) return null;
  const ref = referenceForRwa(rwa);

  const base = {
    rwa: { id: rwa.id, symbol: rwa.symbol, name: rwa.name },
    ticker: ref?.kind === "listed" ? ref.ticker : null,
    privateCompany: ref?.kind === "private",
    days: window,
    attribution: COINGECKO_ATTRIBUTION,
    fetchedAt: new Date().toISOString(),
  };

  const tokenOnly = (note: string, realInterval: DriftResponse["realInterval"] = null): DriftResponse => ({
    ...base,
    note,
    realInterval,
    points: chart.prices.map(([t, p]) => ({
      t: iso(t),
      tokenPrice: p,
      session: null,
      marketOpen: null,
      realPrice: null,
      realAsOf: null,
      gapPct: null,
    })),
    sessions: [],
    summary: { points: chart.prices.length, withGap: 0, meanGapPct: { pre: null, regular: null, post: null } },
    sources: { token: "Coingecko", real: null },
  });

  if (ref?.kind === "private") return tokenOnly(ref.reason);
  if (!ref) return tokenOnly("No public listing known for this asset");

  const real = await getRealIntraday(ref.ticker, window);
  const maxAge = real.interval === "30m" ? 30 * 60_000 : 60 * 60_000;

  const sums: Record<Session, { n: number; sum: number }> = {
    pre: { n: 0, sum: 0 },
    regular: { n: 0, sum: 0 },
    post: { n: 0, sum: 0 },
  };
  const points: DriftPoint[] = chart.prices.map(([t, tokenPrice]) => {
    const session = sessionAt(t, real.sessions);
    // Outside any session there is no current real price: leave it empty.
    const bar = session === "closed" ? null : realAt(t, real.bars, maxAge);
    const gapPct = bar ? computeGapPercent(tokenPrice, bar.close) : null;
    if (gapPct !== null && session !== "closed") {
      sums[session].n++;
      sums[session].sum += gapPct;
    }
    return {
      t: iso(t),
      tokenPrice,
      session,
      marketOpen: session === "regular",
      realPrice: bar?.close ?? null,
      realAsOf: bar ? iso(bar.end) : null,
      gapPct,
    };
  });

  const mean = (s: Session) => (sums[s].n ? sums[s].sum / sums[s].n : null);
  return {
    ...base,
    note: null,
    realInterval: real.interval,
    points,
    sessions: real.sessions.map((s) => ({ session: s.session, start: iso(s.start), end: iso(s.end) })),
    summary: {
      points: points.length,
      withGap: points.filter((p) => p.gapPct !== null).length,
      meanGapPct: { pre: mean("pre"), regular: mean("regular"), post: mean("post") },
    },
    sources: { token: "Coingecko", real: "Yahoo Finance" },
  };
}
