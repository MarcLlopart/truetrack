import "server-only";

import YahooFinance from "yahoo-finance2";

import {
  alpacaConfigured,
  etDate,
  getAlpacaSnapshots,
  getTradingCalendar,
  recentTradingDays,
  sessionAt,
  toAlpacaSymbol,
  type AlpacaSnapshot,
  type TradingDay,
} from "./alpaca";

/**
 * Reference-price layer: maps tokenised stocks/ETFs on Solana to the real
 * listed ticker, fetches the real price from Yahoo Finance, and computes the
 * gap between the token price and the real price.
 *
 * Server-only. Never import this from client components.
 */

// ---------------------------------------------------------------------------
// Mapping: tokenised asset -> real ticker
// ---------------------------------------------------------------------------

export type ReferenceMapping =
  | { kind: "listed"; ticker: string; name: string }
  | { kind: "private"; ticker: null; name: string; reason: string };

/** Underlying companies / funds, keyed by the ticker Yahoo Finance uses. */
const LISTED: Record<string, { name: string; aliases: string[] }> = {
  AAPL: { name: "Apple", aliases: ["apple"] },
  ABT: { name: "Abbott", aliases: ["abbott", "abbott laboratories"] },
  ABBV: { name: "AbbVie", aliases: ["abbvie"] },
  ACN: { name: "Accenture", aliases: ["accenture"] },
  AMD: { name: "AMD", aliases: ["amd", "advanced micro devices"] },
  AMZN: { name: "Amazon", aliases: ["amazon"] },
  // Listed by Dec 2026 (checked on Yahoo Finance: "Anthropic, PBC").
  ANT: { name: "Anthropic", aliases: ["anthropic", "anthropic pbc"] },
  AVGO: { name: "Broadcom", aliases: ["broadcom"] },
  BAC: { name: "Bank of America", aliases: ["bank of america"] },
  "BRK-B": { name: "Berkshire Hathaway", aliases: ["berkshire hathaway", "berkshire"] },
  COIN: { name: "Coinbase", aliases: ["coinbase"] },
  CRCL: { name: "Circle", aliases: ["circle", "circle internet group"] },
  CRWD: { name: "CrowdStrike", aliases: ["crowdstrike"] },
  CSCO: { name: "Cisco", aliases: ["cisco"] },
  CVX: { name: "Chevron", aliases: ["chevron"] },
  GLD: { name: "SPDR Gold Shares", aliases: ["gold", "spdr gold", "gold etf"] },
  GOOGL: { name: "Alphabet", aliases: ["alphabet", "google"] },
  GME: { name: "GameStop", aliases: ["gamestop"] },
  HD: { name: "Home Depot", aliases: ["home depot"] },
  HOOD: { name: "Robinhood", aliases: ["robinhood"] },
  IBM: { name: "IBM", aliases: ["ibm", "international business machines"] },
  INTC: { name: "Intel", aliases: ["intel"] },
  JNJ: { name: "Johnson & Johnson", aliases: ["johnson & johnson", "johnson and johnson"] },
  JPM: { name: "JPMorgan Chase", aliases: ["jpmorgan", "jpmorgan chase", "jp morgan"] },
  KO: { name: "Coca-Cola", aliases: ["coca-cola", "coca cola"] },
  LLY: { name: "Eli Lilly", aliases: ["eli lilly", "lilly"] },
  MA: { name: "Mastercard", aliases: ["mastercard"] },
  MCD: { name: "McDonald's", aliases: ["mcdonald's", "mcdonalds"] },
  META: { name: "Meta Platforms", aliases: ["meta", "meta platforms"] },
  MRK: { name: "Merck", aliases: ["merck"] },
  MSFT: { name: "Microsoft", aliases: ["microsoft"] },
  MSTR: { name: "Strategy", aliases: ["microstrategy", "strategy"] },
  // "Nasdaq Inc." the company; plain "Nasdaq" (e.g. "Nasdaq xStock") is the QQQ fund.
  NDAQ: { name: "Nasdaq Inc.", aliases: ["nasdaq inc"] },
  NFLX: { name: "Netflix", aliases: ["netflix"] },
  NVDA: { name: "NVIDIA", aliases: ["nvidia"] },
  ORCL: { name: "Oracle", aliases: ["oracle"] },
  PEP: { name: "PepsiCo", aliases: ["pepsico", "pepsi"] },
  PFE: { name: "Pfizer", aliases: ["pfizer"] },
  PG: { name: "Procter & Gamble", aliases: ["procter & gamble", "procter and gamble"] },
  PLTR: { name: "Palantir", aliases: ["palantir"] },
  PM: { name: "Philip Morris", aliases: ["philip morris"] },
  // Listed by Dec 2026 (checked on Yahoo Finance: "Space Exploration Technologies").
  SPCX: { name: "SpaceX", aliases: ["spacex", "space exploration technologies"] },
  QQQ: { name: "Invesco QQQ", aliases: ["nasdaq", "nasdaq 100", "qqq", "invesco qqq"] },
  SPY: { name: "SPDR S&P 500 ETF", aliases: ["sp500", "s&p 500", "s&p500", "spy"] },
  TQQQ: { name: "ProShares UltraPro QQQ", aliases: ["tqqq"] },
  TSLA: { name: "Tesla", aliases: ["tesla"] },
  UNH: { name: "UnitedHealth", aliases: ["unitedhealth", "unitedhealth group"] },
  V: { name: "Visa", aliases: ["visa"] },
  VTI: { name: "Vanguard Total Stock Market ETF", aliases: ["vanguard", "vti"] },
  WMT: { name: "Walmart", aliases: ["walmart"] },
  XOM: { name: "Exxon Mobil", aliases: ["exxon", "exxon mobil", "exxonmobil"] },
};

/**
 * Private companies that are tokenised but have no public market price.
 * SpaceX (SPCX) and Anthropic (ANT) were here until they listed; their
 * pre-IPO tokens are still caught by PRE_IPO below.
 */
const PRIVATE: Record<string, string> = {
  openai: "OpenAI",
  xai: "xAI",
  stripe: "Stripe",
  databricks: "Databricks",
  neuralink: "Neuralink",
  kraken: "Kraken",
};

const PRIVATE_REASON = "Private company: no public market price";

/**
 * Pre-IPO wrappers (PreStocks, Republic, Tessera): claims on private shares,
 * not on a listed share, even when the company has since listed. Coingecko
 * keeps them under separate "(Pre-IPO)" RWAs.
 */
const PRE_IPO = /\bpre-?ipo\b|\bprestocks?\b|\btessera\b|\brepublic pre/i;

/** Wrapper words issuers add to the underlying name. Order matters: longest first. */
const ISSUER_NOISE = [
  /\(ondo tokeni[sz]ed( stock| etf)?\)/g,
  /\bondo tokeni[sz]ed( stock| etf)?\b/g,
  /\btokeni[sz]ed (stock|etf|equity)\b/g,
  /\bxstocks?\b/g,
  /\bprestocks?\b/g,
  /\bondo\b/g,
  /[()]/g,
];
const COMPANY_SUFFIX = /\b(inc|corp|corporation|co|ltd|plc|class [ab])\b/g;

function normaliseName(raw: string, stripCompanySuffix = true): string {
  let s = raw.toLowerCase();
  for (const re of ISSUER_NOISE) s = s.replace(re, " ");
  s = s.replace(/[.,]/g, " ");
  if (stripCompanySuffix) s = s.replace(COMPANY_SUFFIX, " ");
  return s.replace(/\s+/g, " ").trim();
}

const ALIAS_TO_TICKER = new Map<string, string>();
for (const [ticker, { aliases }] of Object.entries(LISTED)) {
  for (const a of aliases) ALIAS_TO_TICKER.set(a, ticker);
}

/**
 * Map a tokenised asset (by name, and optionally its token symbol) to the real
 * ticker. Returns null when the asset is not recognised: callers must then
 * show no reference price rather than guess.
 *
 * Examples:
 *   "Tesla xStock" -> TSLA
 *   "Tesla (Ondo Tokenized Stock)" -> TSLA
 *   "SpaceX" -> private, no public price
 */
export function mapToReference(name: string, symbol?: string): ReferenceMapping | null {
  if (PRE_IPO.test(name)) return preIpo(name);
  const n = normaliseName(name);

  const privateName = PRIVATE[n] ?? PRIVATE[n.replace(/\s+/g, "")];
  if (privateName) {
    return {
      kind: "private",
      ticker: null,
      name: privateName,
      reason: PRIVATE_REASON,
    };
  }

  // Exact name first ("Nasdaq Inc."), then without company suffixes ("Apple Inc." -> "apple").
  const byName = ALIAS_TO_TICKER.get(normaliseName(name, false)) ?? ALIAS_TO_TICKER.get(n);
  if (byName) return { kind: "listed", ticker: byName, name: LISTED[byName].name };

  // Fall back to the token symbol: xStocks use "TSLAx", Ondo uses "TSLAon".
  if (symbol) {
    const base = symbol.trim().replace(/(on|x)$/i, "").toUpperCase();
    const ticker = base === "BRK.B" || base === "BRKB" ? "BRK-B" : base;
    if (LISTED[ticker]) return { kind: "listed", ticker, name: LISTED[ticker].name };
    if (PRIVATE[base.toLowerCase()]) {
      return {
        kind: "private",
        ticker: null,
        name: PRIVATE[base.toLowerCase()],
        reason: PRIVATE_REASON,
      };
    }
  }

  return null;
}

function preIpo(name: string): ReferenceMapping {
  return {
    kind: "private",
    ticker: null,
    name: name.replace(/\s*\(pre-?ipo\)\s*/i, "").trim(),
    reason: "Pre-IPO token: a claim on private shares, so there is no public market price",
  };
}

/**
 * Real (Yahoo Finance) ticker for a Coingecko RWA, from its `symbol` and `name`.
 *
 * Checked live against all stock and ETF RWAs: the RWA symbol is the listed
 * ticker, already in Yahoo's form for non-US listings ("700.hk", "005930.ks",
 * "ib01.l"). The exceptions handled here:
 * - US share classes use a dot ("brk.b"); Yahoo uses a dash ("BRK-B").
 * - Hong Kong codes under 4 digits are zero-padded ("700.hk" -> "0700.HK").
 * On 2 Dec 2026 Yahoo priced 1,075 of the 1,077 tickers this gives; WBD and
 * ATKR returned nothing (no longer listed on Yahoo), so they get no real price.
 * - Pre-IPO RWAs ("Anthropic (Pre-IPO)", symbol "anthropic") have no public
 *   price, even where the company has since listed under its own RWA
 *   ("Anthropic", symbol "ant").
 * Anything that does not look like a ticker falls back to mapToReference.
 */
export function referenceForRwa(rwa: { symbol: string; name: string }): ReferenceMapping | null {
  const name = rwa.name.trim();
  if (PRE_IPO.test(name)) return preIpo(name);

  const sym = rwa.symbol.trim().toUpperCase();
  // 1-6 letters/digits, optionally a share class (.A/.B/.C) or an exchange suffix (.HK, .KS, .L, ...).
  if (/^[A-Z0-9]{1,6}(\.[A-Z]{1,3})?$/.test(sym)) {
    let ticker = /^[A-Z]+\.[ABC]$/.test(sym) ? sym.replace(".", "-") : sym;
    // Yahoo writes Hong Kong codes with 4 digits: "700.hk" -> "0700.HK".
    const hk = ticker.match(/^(\d{1,3})\.HK$/);
    if (hk) ticker = `${hk[1].padStart(4, "0")}.HK`;
    return { kind: "listed", ticker, name };
  }
  return mapToReference(name);
}

// ---------------------------------------------------------------------------
// Real prices (Yahoo Finance), with an in-memory cache
// ---------------------------------------------------------------------------

export type ReferencePrice = {
  ticker: string;
  /** Most recent real trade price: regular session, or pre/post market if newer. */
  price: number;
  currency: string;
  /** Which session `price` comes from. */
  session: "regular" | "pre" | "post";
  /** When `price` was set, ISO 8601. */
  asOf: string;
  /** Regular-session close/last, for reference. */
  regularMarketPrice: number;
  /** Close of the regular session before the latest one (Yahoo regularMarketPreviousClose). */
  regularMarketPreviousClose: number | null;
  /** Latest regular session vs the one before, percent (Yahoo regularMarketChangePercent). */
  regularMarketChangePercent: number | null;
  /**
   * The real stock's move behind `price`, percent, against the last regular
   * close before it: during the regular session vs the previous close; in pre-
   * or after-hours vs the latest close (`regularMarketPrice`). Null when Yahoo
   * gives no close to compare with.
   */
  changeSinceLastClosePct: number | null;
  /** The close `changeSinceLastClosePct` is measured against. */
  lastClose: number | null;
  marketState: string | undefined;
  /** Who supplied `price`. */
  source: RealPriceSource;
  /**
   * Who supplied the close used for `changeSinceLastClosePct`: Yahoo's
   * official close where available, else Alpaca's IEX daily bar (IEX-only,
   * can differ from the official close by ~0.1%).
   */
  closeSource: RealPriceSource | null;
};

export type RealPriceSource = "Alpaca (IEX)" | "Yahoo Finance";

const CACHE_TTL_MS = 60_000;

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

const cache = new Map<string, { value: ReferencePrice | null; expires: number }>();
let inflight: Promise<void> | null = null;

function toIso(d: Date | number | undefined): string | undefined {
  if (d === undefined) return undefined;
  const date = d instanceof Date ? d : new Date(d * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

type YahooQuote = {
  symbol: string;
  currency?: string;
  marketState?: string;
  regularMarketPrice?: number;
  regularMarketPreviousClose?: number;
  regularMarketChangePercent?: number;
  regularMarketTime?: Date | number;
  preMarketPrice?: number;
  preMarketTime?: Date | number;
  postMarketPrice?: number;
  postMarketTime?: Date | number;
};

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function fromQuote(q: YahooQuote): ReferencePrice | null {
  if (typeof q.regularMarketPrice !== "number" || !q.regularMarketTime) return null;

  type Candidate = { price: number; time: Date | number; session: ReferencePrice["session"] };
  const candidates: Candidate[] = [
    { price: q.regularMarketPrice, time: q.regularMarketTime, session: "regular" },
  ];
  if (typeof q.preMarketPrice === "number" && q.preMarketTime) {
    candidates.push({ price: q.preMarketPrice, time: q.preMarketTime, session: "pre" });
  }
  if (typeof q.postMarketPrice === "number" && q.postMarketTime) {
    candidates.push({ price: q.postMarketPrice, time: q.postMarketTime, session: "post" });
  }
  const ms = (t: Date | number) => (t instanceof Date ? t.getTime() : t * 1000);
  const latest = candidates.reduce((a, b) => (ms(b.time) > ms(a.time) ? b : a));

  return {
    ticker: q.symbol,
    price: latest.price,
    currency: q.currency ?? "USD",
    session: latest.session,
    asOf: toIso(latest.time) ?? new Date().toISOString(),
    regularMarketPrice: q.regularMarketPrice,
    regularMarketPreviousClose: finite(q.regularMarketPreviousClose),
    regularMarketChangePercent: finite(q.regularMarketChangePercent),
    ...(() => {
      const lastClose = latest.session === "regular" ? finite(q.regularMarketPreviousClose) : q.regularMarketPrice;
      return {
        lastClose,
        changeSinceLastClosePct: lastClose && lastClose > 0 ? (latest.price / lastClose - 1) * 100 : null,
      };
    })(),
    marketState: q.marketState,
    source: "Yahoo Finance",
    closeSource: "Yahoo Finance",
  };
}

/** While a US session is open, an IEX trade older than this is not "the latest price". */
const ALPACA_FRESH_MS = 15 * 60_000;

/**
 * Pick the real price for one ticker from Alpaca (IEX) and Yahoo.
 * 1. Alpaca, when its trade is fresh: within 15 minutes while a US session is
 *    open, or from the latest trading day when the market is closed.
 * 2. Yahoo (consolidated tape), otherwise.
 * 3. Alpaca's trade from the last two trading days, if Yahoo has nothing.
 * 4. Nothing (e.g. a delisted stock whose last IEX trade is weeks old).
 */
function choose(
  ticker: string,
  a: AlpacaSnapshot | undefined,
  y: ReferencePrice | null | undefined,
  ctx: { now: number; calendar: Map<string, TradingDay> | null; days: string[] },
): ReferencePrice | null {
  const nowSession = sessionAt(ctx.now, ctx.calendar);
  const aDay = a ? etDate(a.time) : null;
  const aRecent = a != null && aDay != null && ctx.days.includes(aDay);
  const aFresh =
    a != null &&
    aRecent &&
    (nowSession === "closed" ? aDay === ctx.days[0] : ctx.now - a.time <= ALPACA_FRESH_MS);

  if (!(aFresh || (!y && aRecent))) return y ?? null;

  const trade = a!;
  const tradeSession = sessionAt(trade.time, ctx.calendar);
  const session: ReferencePrice["session"] = tradeSession === "closed" ? "post" : tradeSession;

  // The close to measure the move against: the regular close before the trade's session.
  let lastClose: number | null = null;
  let closeSource: RealPriceSource | null = null;
  if (y) {
    lastClose = session === "regular" ? y.regularMarketPreviousClose : y.regularMarketPrice;
    closeSource = lastClose != null ? "Yahoo Finance" : null;
  }
  if (lastClose == null) {
    const bars = [trade.dailyBar, trade.prevDailyBar].filter((b): b is NonNullable<typeof b> => b != null);
    const pick =
      session === "post" ? bars.find((b) => b.date === aDay) : bars.find((b) => b.date < (aDay as string));
    lastClose = pick?.close ?? null;
    closeSource = pick ? "Alpaca (IEX)" : null;
  }

  return {
    ticker,
    price: trade.price,
    currency: "USD",
    session,
    asOf: new Date(trade.time).toISOString(),
    regularMarketPrice: y?.regularMarketPrice ?? (session === "regular" ? trade.price : (lastClose ?? trade.price)),
    regularMarketPreviousClose: y?.regularMarketPreviousClose ?? null,
    regularMarketChangePercent: y?.regularMarketChangePercent ?? null,
    lastClose,
    changeSinceLastClosePct: lastClose && lastClose > 0 ? (trade.price / lastClose - 1) * 100 : null,
    marketState: y?.marketState ?? nowSession.toUpperCase(),
    source: "Alpaca (IEX)",
    closeSource,
  };
}

async function fetchYahoo(tickers: string[]): Promise<Map<string, ReferencePrice | null>> {
  const out = new Map<string, ReferencePrice | null>();
  for (let i = 0; i < tickers.length; i += 100) {
    const batch = tickers.slice(i, i + 100);
    const quotes = (await yahooFinance.quote(batch, {}, { validateResult: false })) as YahooQuote[] | YahooQuote;
    for (const q of Array.isArray(quotes) ? quotes : [quotes]) out.set(q.symbol.toUpperCase(), fromQuote(q));
  }
  return out;
}

async function fetchAlpaca(tickers: string[]): Promise<Map<string, AlpacaSnapshot>> {
  const symbolOf = new Map<string, string>();
  for (const t of tickers) {
    const sym = toAlpacaSymbol(t);
    if (sym) symbolOf.set(sym, t);
  }
  const snaps = await getAlpacaSnapshots([...symbolOf.keys()]);
  const out = new Map<string, AlpacaSnapshot>();
  for (const [sym, snap] of snaps) out.set(symbolOf.get(sym)!, snap);
  return out;
}

/**
 * Latest real price for each ticker: Alpaca (IEX) first, Yahoo Finance as the
 * fallback (see choose()). Each price names its source, session and time.
 * Tickers no source can price are omitted (never filled with a made-up value).
 * Throws only when every source failed. Cached for 60 seconds per ticker.
 */
export async function getReferencePrices(
  tickers: string[],
): Promise<Map<string, ReferencePrice>> {
  const wanted = [...new Set(tickers.map((t) => t.trim().toUpperCase()).filter(Boolean))];

  // Wait for any fetch already under way so concurrent callers share it.
  if (inflight) await inflight.catch(() => {});

  const now = Date.now();
  const missing = wanted.filter((t) => {
    const hit = cache.get(t);
    return !hit || hit.expires <= now;
  });

  if (missing.length > 0) {
    const run = (async () => {
      const useAlpaca = alpacaConfigured();
      const [yahoo, alpaca, calendar] = await Promise.all([
        fetchYahoo(missing).catch((error: unknown) => {
          console.warn("Yahoo Finance unavailable:", error instanceof Error ? error.message : error);
          return null;
        }),
        useAlpaca
          ? fetchAlpaca(missing).catch((error: unknown) => {
              console.warn("Alpaca unavailable:", error instanceof Error ? error.message : error);
              return null;
            })
          : Promise.resolve(null),
        useAlpaca ? getTradingCalendar() : Promise.resolve(null),
      ]);
      if (!yahoo && !alpaca) throw new Error("No real-price source is available (Alpaca and Yahoo Finance both failed)");

      const now = Date.now();
      const ctx = { now, calendar, days: recentTradingDays(now, calendar) };
      const expires = now + CACHE_TTL_MS;
      // Tickers with no price are remembered too, so we don't hammer the sources.
      for (const t of missing) {
        cache.set(t, { value: choose(t, alpaca?.get(t), yahoo?.get(t), ctx), expires });
      }
    })();
    inflight = run;
    try {
      await run;
    } finally {
      if (inflight === run) inflight = null;
    }
  }

  const out = new Map<string, ReferencePrice>();
  for (const t of wanted) {
    const v = cache.get(t)?.value;
    if (v) out.set(t, v);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Real intraday prices and trading sessions (Yahoo Finance)
// ---------------------------------------------------------------------------

export type Session = "pre" | "regular" | "post";

export type SessionPeriod = { session: Session; start: number; end: number };

/** One Yahoo bar. `start`/`end` are unix ms; `close` is the price at `end`. */
export type RealBar = { start: number; end: number; close: number; session: Session | null };

export type RealIntraday = {
  ticker: string;
  interval: "30m" | "1h";
  bars: RealBar[];
  /** Exchange trading sessions in the window (pre, regular, post), from Yahoo. Days with none were closed. */
  sessions: SessionPeriod[];
  exchangeTimezone: string;
  source: "Yahoo Finance";
};

const INTRADAY_TTL_MS = 15 * 60_000;
const intradayCache = new Map<string, { value: Promise<RealIntraday>; expires: number }>();

type YahooPeriod = { start: Date | number; end: Date | number };
type YahooChart = {
  meta: {
    exchangeTimezoneName: string;
    tradingPeriods?: YahooPeriod[][] | { pre?: YahooPeriod[][]; regular?: YahooPeriod[][]; post?: YahooPeriod[][] };
  };
  quotes: { date: Date | number; close: number | null }[];
};
const ms = (d: Date | number) => (d instanceof Date ? d.getTime() : d * 1000);

function flattenPeriods(raw: unknown, session: Session): SessionPeriod[] {
  if (!Array.isArray(raw)) return [];
  return (raw as YahooPeriod[][]).flat().map((p) => ({ session, start: ms(p.start), end: ms(p.end) }));
}

/**
 * Real intraday prices with pre- and post-market, over the past `days` days.
 * Uses 30-minute bars up to 59 days (they line up with Coingecko's hourly
 * points) and 1-hour bars beyond (Yahoo keeps 30m data for about 60 days).
 * Cached in memory for 15 minutes.
 */
export function getRealIntraday(ticker: string, days: number): Promise<RealIntraday> {
  const interval = days <= 59 ? "30m" : "1h";
  const key = `${ticker}|${interval}|${days}`;
  const hit = intradayCache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  const value = (async (): Promise<RealIntraday> => {
    const result = (await yahooFinance.chart(
      ticker,
      { period1: new Date(Date.now() - days * 86_400_000), interval, includePrePost: true },
      { validateResult: false },
    )) as YahooChart;
    const meta = result.meta;
    const tp = meta.tradingPeriods;
    let sessions: SessionPeriod[];
    if (Array.isArray(tp)) {
      sessions = flattenPeriods(tp, "regular");
    } else {
      sessions = [
        ...flattenPeriods(tp?.pre, "pre"),
        ...flattenPeriods(tp?.regular, "regular"),
        ...flattenPeriods(tp?.post, "post"),
      ];
    }
    sessions.sort((a, b) => a.start - b.start);

    const step = interval === "30m" ? 30 * 60_000 : 60 * 60_000;
    const bars: RealBar[] = [];
    for (const q of result.quotes) {
      if (typeof q.close !== "number" || !Number.isFinite(q.close)) continue;
      const start = ms(q.date);
      const period = sessions.find((s) => start >= s.start && start < s.end);
      // A bar ends after one interval, or earlier when its session ends (e.g. 9:00-9:30 ET).
      const end = Math.min(start + step, period?.end ?? Infinity);
      bars.push({ start, end, close: q.close, session: period?.session ?? null });
    }
    return {
      ticker,
      interval,
      bars,
      sessions,
      exchangeTimezone: meta.exchangeTimezoneName,
      source: "Yahoo Finance",
    };
  })();

  intradayCache.set(key, { value, expires: Date.now() + INTRADAY_TTL_MS });
  value.catch(() => intradayCache.delete(key)); // don't cache failures
  return value;
}

// ---------------------------------------------------------------------------
// Gap
// ---------------------------------------------------------------------------

/**
 * Gap between the token price and the real price, in percent.
 * Positive = token trades at a premium; negative = discount.
 * Returns null when either price is missing or not a positive number.
 */
/**
 * A token whose price is more than 1.5x, or less than 2/3, of the reference
 * is not priced per one share (split not applied, multi-share token, etc.).
 * Genuine premiums on tokenised stocks are a few percent, so this cannot hide
 * a real gap; it only stops a 10x unit mismatch showing as "+900%".
 */
export const BASIS_RATIO_MAX = 1.5;

/** True when token/reference shows the two are on different price bases. */
export function basisDiffers(ratio: number | null | undefined): boolean {
  return typeof ratio === "number" && Number.isFinite(ratio) && (ratio > BASIS_RATIO_MAX || ratio < 1 / BASIS_RATIO_MAX);
}

export type RealComparison =
  | { status: "gap"; gapPct: number }
  /** The token is not priced per one real share: no gap is shown. `ratio` is token / real. */
  | { status: "basis-differs"; ratio: number }
  /** No usable price on one side. */
  | { status: "unavailable" };

/**
 * Compare a token price with the real price of one share. Use this, not
 * computeGapPercent, wherever a gap is shown for a token: it never turns a
 * unit mismatch into a gap, and it never rescales (no issuer or Coingecko
 * data states the ratio).
 */
export function compareToReal(
  tokenPrice: number | null | undefined,
  realPrice: number | null | undefined,
  opts: { basisDiffers?: boolean } = {},
): RealComparison {
  const gapPct = computeGapPercent(tokenPrice, realPrice);
  if (gapPct === null) return { status: "unavailable" };
  const ratio = (tokenPrice as number) / (realPrice as number);
  if (opts.basisDiffers || basisDiffers(ratio)) return { status: "basis-differs", ratio };
  return { status: "gap", gapPct };
}

export function computeGapPercent(
  tokenPrice: number | null | undefined,
  referencePrice: number | null | undefined,
): number | null {
  if (
    typeof tokenPrice !== "number" ||
    typeof referencePrice !== "number" ||
    !Number.isFinite(tokenPrice) ||
    !Number.isFinite(referencePrice) ||
    tokenPrice <= 0 ||
    referencePrice <= 0
  ) {
    return null;
  }
  return ((tokenPrice - referencePrice) / referencePrice) * 100;
}
