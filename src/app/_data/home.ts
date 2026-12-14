import "server-only";

import { LIQUID_USD, type Row, type Snapshot } from "./snapshot";

/**
 * Home-page summary numbers, all derived from the market snapshot (CoinGecko
 * token data + real prices). Nothing here is estimated or invented: every
 * figure is a count, median or difference of numbers already on the page.
 */

export type Signal = {
  /** What is measured, in plain words. */
  label: string;
  /** The measured value, formatted. */
  value: string;
  /** +1 supportive, -1 against, 0 neutral (inside the dead zone). */
  sign: -1 | 0 | 1;
  /** The threshold rule for this signal. */
  rule: string;
};

export type Sentiment = {
  label: "Positive" | "Leaning positive" | "Mixed" | "Leaning negative" | "Negative";
  tone: "up" | "down" | "flat";
  score: number;
  signals: Signal[];
  /** How the label is computed, shown on hover and in "How is sentiment calculated?". */
  rule: string;
  /** Number of liquid tokens the signals are computed on. */
  n: number;
};

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const signOf = (v: number, dead: number): -1 | 0 | 1 => (v > dead ? 1 : v < -dead ? -1 : 0);
const pp = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}%`;

/** Liquid tokens (≥ $1M 24h volume) with a 24h change: the population every signal uses. */
const liquid = (s: Snapshot): Row[] => s.rows.filter((r) => (r.volume24h ?? 0) >= LIQUID_USD && r.change24h != null);

export function sentiment(s: Snapshot): Sentiment | null {
  const rows = liquid(s);
  if (rows.length < 10) return null;

  const up = rows.filter((r) => r.change24h! > 0).length;
  const down = rows.filter((r) => r.change24h! < 0).length;
  const breadth = up + down ? (up - down) / (up + down) : 0;

  const med = median(rows.map((r) => r.change24h!))!;

  const withGap = rows.filter((r) => r.gapPct != null && !r.basisDiffers);
  const above = withGap.filter((r) => r.gapPct! > 0).length;
  const below = withGap.filter((r) => r.gapPct! < 0).length;
  const premium = withGap.length ? (above - below) / withGap.length : 0;

  const signals: Signal[] = [
    {
      label: "Breadth",
      value: `${up} up, ${down} down`,
      sign: signOf(breadth, 0.15),
      rule: "(up − down) ÷ (up + down) above +0.15 counts +1, below −0.15 counts −1",
    },
    {
      label: "Median 24h move",
      value: pp(med),
      sign: signOf(med, 0.5),
      rule: "above +0.5% counts +1, below −0.5% counts −1",
    },
  ];
  if (withGap.length >= 10) {
    signals.push({
      label: "Tokens vs share price",
      value: `${above} above, ${below} below`,
      sign: signOf(premium, 0.2),
      rule: "(above − below) ÷ tokens checked above +0.2 counts +1 (Solana buyers paying up), below −0.2 counts −1",
    });
  }

  const score = signals.reduce((a, x) => a + x.sign, 0);
  const label: Sentiment["label"] =
    score >= 2 ? "Positive" : score === 1 ? "Leaning positive" : score === 0 ? "Mixed" : score === -1 ? "Leaning negative" : "Negative";
  return {
    label,
    tone: score > 0 ? "up" : score < 0 ? "down" : "flat",
    score,
    signals,
    n: rows.length,
    rule: `Computed from the ${rows.length} tokenised stocks and ETFs on Solana with at least $1M traded in 24h. Each signal scores +1, 0 or −1; the sum (${signals.length > 2 ? "−3 to +3" : "−2 to +2"}) gives the label: 2 or more positive, 1 leaning positive, 0 mixed, −1 leaning negative, −2 or less negative. A description of today's data, not a forecast.`,
  };
}

export type IndexMove = { label: string; ticker: string; changePct: number | null; source: string | null };

/** The real S&P 500 and Nasdaq 100 moves, via the ETFs' real prices already in the snapshot (SPY, QQQ). */
export function indexMoves(s: Snapshot): IndexMove[] {
  const find = (t: string) => s.rows.find((r) => r.ticker?.toUpperCase() === t && r.real);
  return [
    { label: "S&P 500", ticker: "SPY" },
    { label: "Nasdaq 100", ticker: "QQQ" },
  ].map(({ label, ticker }) => {
    const r = find(ticker);
    return { label, ticker, changePct: r?.real?.changePct ?? null, source: r?.real?.source ?? null };
  });
}

export type MarketSession = { label: string; tone: "open" | "extended" | "closed"; asOf: string | null };

/**
 * US market session from the real SPY quote: its own session field, and
 * "closed" when the latest real trade is over 90 minutes old (overnight,
 * weekends, holidays).
 */
export function marketSession(s: Snapshot): MarketSession | null {
  const spy = s.rows.find((r) => r.ticker?.toUpperCase() === "SPY" && r.real)?.real;
  if (!spy) return null;
  const age = Date.parse(s.fetchedAt) - Date.parse(spy.asOf);
  if (age > 90 * 60_000) return { label: "US market closed", tone: "closed", asOf: spy.asOf };
  if (spy.session === "regular") return { label: "US market open", tone: "open", asOf: spy.asOf };
  return { label: spy.session === "pre" ? "US pre-market" : "US after hours", tone: "extended", asOf: spy.asOf };
}
