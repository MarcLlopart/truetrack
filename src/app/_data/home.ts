import "server-only";

import { LIQUID_USD, type Row, shortName, type Snapshot } from "./snapshot";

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

/**
 * The opening comparison on Today: one liquid token next to its share, built
 * only from the snapshot. Null when no token has a comparable share quote, so
 * the page falls back to the recap.
 */
export type LeadComparison = {
  /** opposite / diverged: the two recent returns disagree; quiet: lead with how many tokens track; gap: just the price gap. */
  kind: "opposite" | "diverged" | "quiet" | "gap";
  name: string;
  ticker: string;
  token: { id: string; symbol: string; issuer: string | null; price: number; change24h: number; at: string };
  share: {
    price: number;
    changePct: number;
    session: "regular" | "pre" | "post";
    asOf: string;
    source: string;
    closeSource: string | null;
    /** The share quote is over 90 minutes older than the snapshot (market shut): label it as the last trade. */
    stale: boolean;
  };
  gapPct: number;
  /** Other issuers' tokens of the same stock, for "Compare issuers". */
  otherIssuers: number;
  /** How many actively traded tokens are within 0.5% of the share price. */
  tracking: { good: number; n: number };
};

const MAX_QUOTE_AGE_MS = 4 * 24 * 3600_000;
const STALE_QUOTE_MS = 90 * 60_000;
const RECENT_QUOTE_MS = 24 * 3600_000;

export function leadComparison(s: Snapshot): LeadComparison | null {
  const now = Date.parse(s.fetchedAt);
  const candidates = s.groups.filter((g) => {
    const r = g.lead;
    return (
      g.volume >= LIQUID_USD &&
      g.ticker &&
      r.price != null &&
      r.change24h != null &&
      r.gapPct != null &&
      !r.basisDiffers &&
      r.real?.changePct != null &&
      now - Date.parse(r.real.asOf) <= MAX_QUOTE_AGE_MS
    );
  });
  if (!candidates.length) return null;
  // Prefer stocks with a second issuer, so "Compare issuers" has something to compare.
  const pool = candidates.some((g) => g.tokens.length > 1) ? candidates.filter((g) => g.tokens.length > 1) : candidates;
  // Contrasting the two returns only makes sense when the share's move is recent: a
  // Friday close set against a Monday 24h token move would mislead.
  const recent = (g: (typeof pool)[number]) => now - Date.parse(g.lead.real!.asOf) <= RECENT_QUOTE_MS;
  const spread = (g: (typeof pool)[number]) => (recent(g) ? Math.abs(g.lead.change24h! - g.lead.real!.changePct!) : 0);
  const opposite = (g: (typeof pool)[number]) =>
    recent(g) &&
    Math.sign(g.lead.change24h!) !== Math.sign(g.lead.real!.changePct!) &&
    Math.abs(g.lead.change24h!) >= 0.5 &&
    Math.abs(g.lead.real!.changePct!) >= 0.5;
  const ranked = [...pool].sort((a, b) => Number(opposite(b)) - Number(opposite(a)) || spread(b) - spread(a) || b.volume - a.volume);
  let pick = ranked[0];
  let kind: LeadComparison["kind"] = opposite(pick) ? "opposite" : spread(pick) >= 1 ? "diverged" : "quiet";
  // On a quiet day lead with the most traded comparable stock instead of a tiny difference.
  if (kind === "quiet") pick = [...pool].sort((a, b) => b.volume - a.volume)[0];
  if (kind === "quiet" && !s.tracking.n) kind = "gap";
  const r = pick.lead;
  const real = r.real!;
  return {
    kind,
    name: shortName(pick.name),
    ticker: pick.ticker!,
    token: { id: r.id, symbol: r.symbol, issuer: r.issuer, price: r.price!, change24h: r.change24h!, at: s.fetchedAt },
    share: {
      price: real.price,
      changePct: real.changePct!,
      session: real.session,
      asOf: real.asOf,
      source: real.source,
      closeSource: real.closeSource,
      stale: now - Date.parse(real.asOf) > STALE_QUOTE_MS,
    },
    gapPct: r.gapPct!,
    otherIssuers: pick.tokens.length - 1,
    tracking: { good: s.tracking.good, n: s.tracking.n },
  };
}
