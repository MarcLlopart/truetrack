import "server-only";

import { cached } from "@/lib/cache";
import YahooFinance from "yahoo-finance2";

import { getSnapshot, type Group, type Row } from "@/app/_data/snapshot";

import { toAlpacaSymbol } from "./alpaca";
import { getCalendar, getMacroEvents, getTickerEvents, type CalendarEvent } from "./calendar";
import { IEX_ATTRIBUTION, usesIex } from "@/components/ui/attribution";

import { COINGECKO_ATTRIBUTION } from "./coingecko";
import { getLiquidity } from "./liquidity";
import { getHeadlines, NEWS_ATTRIBUTION, type Headline } from "./news";
import { getRealIntraday, getReferencePrices, type ReferencePrice } from "./reference";

/**
 * "Why did it move, and what can I do?" for one tokenised stock or ETF.
 *
 * WHY lists only reasons backed by data, each with its evidence: headlines
 * (Alpaca News), scheduled events (calendar), the move next to the S&P 500,
 * Nasdaq-100 and the stock's sector ETF (real prices), and session context
 * (stock market closed while the token trades). Nothing is inferred beyond what
 * the data shows: a headline is listed as news about the stock, never as the
 * proven cause. When nothing explains the move, it says so.
 *
 * WHAT YOU CAN DO lists facts that matter before acting (gap to the real
 * price, cheapest and most traded token, cost to move the price 2%, the next
 * event) and links. No buy or sell recommendations. Not investment advice.
 */

export type ReasonKind = "event" | "news" | "market" | "sector" | "stock-specific" | "session" | "none";

export interface Evidence {
  /** The fact, e.g. "SPY −1.2% since the last close". */
  label: string;
  source: string;
  url?: string | null;
  /** ISO 8601, when the fact has a time. For headlines: the article's own date (always set). */
  at?: string | null;
  /** Set when the item may be stale, e.g. a headline naming a period too old for its date. */
  flag?: "may-be-outdated";
}

export interface Reason {
  kind: ReasonKind;
  /** One line, plain words. */
  title: string;
  evidence: Evidence[];
}

export type ActionKind = "gap" | "issuer" | "liquidity" | "upcoming" | "link";

export interface Action {
  kind: ActionKind;
  title: string;
  detail?: string;
  /** App path for links ("/simulate?add=…") or an external URL. */
  href?: string;
  source?: string;
}

export interface Explanation {
  rwaId: string;
  name: string;
  ticker: string | null;
  token: { coinId: string; symbol: string; issuer: string | null; price: number | null; change24hPct: number | null };
  real: {
    price: number;
    /** Real move comparable to the token's 24h change (see changeWindow). */
    changePct: number | null;
    /** "24h": over the same 24 hours as the token; "close": since the last close (fallback). */
    changeWindow: "24h" | "close" | null;
    session: ReferencePrice["session"];
    asOf: string;
    source: string;
  } | null;
  /** Ranked: most direct evidence first. */
  why: Reason[];
  /** True when no headline or scheduled event was found for the stock. */
  noNewsOrEvent: boolean;
  whatYouCanDo: Action[];
  disclaimer: string;
  sources: string[];
  builtAt: string;
}

export const DISCLAIMER =
  "Not investment advice. Facts from the sources shown; a headline next to a move does not prove it caused the move.";

/** SPDR sector ETFs, keyed by Yahoo Finance sector names (a fixed definition). */
const SECTOR_ETF: Record<string, string> = {
  Technology: "XLK",
  "Communication Services": "XLC",
  "Consumer Cyclical": "XLY",
  "Consumer Defensive": "XLP",
  "Financial Services": "XLF",
  Healthcare: "XLV",
  Industrials: "XLI",
  Energy: "XLE",
  "Basic Materials": "XLB",
  "Real Estate": "XLRE",
  Utilities: "XLU",
};

/** An earnings-style headline must fall within this many days of a calendar report to count. */
const EARNINGS_NEWS_DAYS = 3;
/** Headlines that read as an earnings report ("Reports Q1 Results", "Q3 earnings beat", …). */
const EARNINGS_HEADLINE =
  /\bearnings\b|\b(Q[1-4]|quarter(ly)?|fiscal|FY\s?\d{2,4}|full[- ]year|annual)\b[^.]*\b(results|revenue|sales|EPS|profit)\b/i;

/**
 * A named reporting period in a headline: "Q1 2026", "fiscal Q1 2026", "first-quarter 2026",
 * "FY2026", "fiscal 2026". Used only to spot stories too old for their date.
 */
const NAMED_PERIOD =
  /\b(?:fiscal\s+)?(?:Q([1-4])|(first|second|third|fourth)[- ]quarter)\D{0,20}?(20\d\d)\b|\b(?:FY|fiscal(?:\s+year)?)\s?(20\d\d|\d\d)\b/i;
/** A period's results are out within about this many days of its end; later headlines may be stale. */
const PERIOD_STALE_DAYS = 130;

/**
 * Latest plausible end of the named period. Fiscal years are named for the year
 * they end, and fiscal quarters end on or before the calendar quarter of the
 * same label, so the calendar quarter or year end is the latest possible end:
 * a headline dated long after it is about an old period, whatever the fiscal calendar.
 */
function namedPeriodEnd(headline: string): { label: string; end: number } | null {
  const m = NAMED_PERIOD.exec(headline);
  if (!m) return null;
  const quarter = m[1] ? Number(m[1]) : m[2] ? ["first", "second", "third", "fourth"].indexOf(m[2].toLowerCase()) + 1 : null;
  const yearRaw = m[3] ?? m[4];
  const year = yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw);
  const end = quarter ? Date.UTC(year, quarter * 3, 0) : Date.UTC(year, 12, 0);
  return { label: m[0].trim(), end };
}

/** Feed order: primary newswires before aggregators (fiscal.ai summarises others and can recycle stories). */
const SOURCE_RANK = (source: string) => (/benzinga/i.test(source) ? 0 : /fiscal\.ai/i.test(source) ? 2 : 1);

/** Only tokens with at least this 24h volume count for "cheapest token" (thin tokens can show stale prices). */
const CHEAPEST_MIN_VOLUME_USD = 100_000;

/** A move within this many percentage points of a benchmark counts as "with" it. */
const WITH_BENCHMARK_PP = 1;
/** Token and real moves further apart than this get a session note. */
const SESSION_GAP_PP = 2;

const yahoo = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

/** Yahoo Finance sector of a stock (null for ETFs and unknowns). Cached for a day. */
async function sectorOfUncached(ticker: string): Promise<string | null> {
  try {
    const r = (await yahoo.quoteSummary(ticker, { modules: ["assetProfile"] }, { validateResult: false })) as {
      assetProfile?: { sector?: string };
    };
    return r.assetProfile?.sector ?? null;
  } catch {
    return null;
  }
}

const pct = (v: number, digits = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}%`;
const usd = (v: number) =>
  v.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: v >= 100 ? 0 : 2 });
const compactUsd = (v: number) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(0)}k` : `$${v.toFixed(0)}`;

/** New York date (YYYY-MM-DD) and minutes since midnight. */
function nyNow(now = new Date()): { date: string; minutes: number; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday };
}

const shiftDate = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

type MarketPhase = "regular" | "pre" | "post" | "closed" | "holiday";

/** US stock market phase now, from the New York clock and the holiday calendar. */
function marketPhase(holidayToday: boolean): MarketPhase {
  const { minutes, weekday } = nyNow();
  if (weekday === 0 || weekday === 6) return "closed";
  if (holidayToday) return "holiday";
  if (minutes >= 570 && minutes < 960) return "regular";
  if (minutes >= 240 && minutes < 570) return "pre";
  if (minutes >= 960 && minutes < 1200) return "post";
  return "closed";
}

const PHASE_TEXT: Record<MarketPhase, string> = {
  regular: "the US market is open",
  pre: "the US market is in pre-market trading",
  post: "the US market is in after-hours trading",
  closed: "the US stock market is closed",
  holiday: "the US stock market is closed for a holiday",
};

/** A real move comparable to the token's 24-hour change. */
interface RealMove {
  pct: number;
  /** "24h": price now vs 24 hours ago (intraday bars, pre/post included); "close": since the last close. */
  window: "24h" | "close";
  source: string;
  at: string;
}

/** Real move over the same 24 hours as the token, from Yahoo intraday bars; else since the last close. */
async function realMove24h(q: ReferencePrice | null, ticker: string): Promise<RealMove | null> {
  if (!q) return null;
  try {
    const day = await getRealIntraday(ticker, 3);
    const cutoff = Date.now() - 24 * 3_600_000;
    const before = day.bars.filter((b) => b.end <= cutoff && b.close > 0).at(-1);
    if (before) return { pct: (q.price / before.close - 1) * 100, window: "24h", source: q.source === "Yahoo Finance" ? "Yahoo Finance" : `${q.source}; Yahoo Finance bars`, at: q.asOf };
  } catch {
    // Fall back to the last close below.
  }
  return q.changeSinceLastClosePct == null
    ? null
    : { pct: q.changeSinceLastClosePct, window: "close", source: q.source, at: q.asOf };
}

const windowText = (m: RealMove) => (m.window === "24h" ? "over 24 hours" : "since the last close");

function eventLabel(e: CalendarEvent): string {
  const time = e.timeET ? ` ${e.timeET} ET` : e.timing ? ` (${e.timing.replace(/_/g, " ")})` : "";
  return `${e.title}: ${e.date}${time}${e.status === "estimated" ? ", estimated date" : ""}`;
}

function findGroup(groups: Group[], rwaId: string): Group | undefined {
  return groups.find((g) => g.key === rwaId || g.lead.rwaId === rwaId);
}

/** Explanation for one underlying (CoinGecko RWA id). Null when it isn't listed. Cached for 5 minutes. */
async function explainMoverUncached(rwaId: string): Promise<Explanation | null> {

  const snap = await getSnapshot();
  const group = findGroup(snap.groups, rwaId);
  if (!group) return null;
  const lead: Row = group.lead;
  const ticker = lead.ticker;
  const etf = lead.kind === "etf";
  const sources = new Set<string>([COINGECKO_ATTRIBUTION]);

  const { date: today } = nyNow();
  const yesterday = shiftDate(today, -1);
  const [sector, macroToday, tickerEvents, headlines, calendarInfo] = await Promise.all([
    ticker && !etf ? sectorOf(ticker) : Promise.resolve(null),
    getMacroEvents({ from: today, to: today }).catch(() => [] as CalendarEvent[]),
    // 35 days back: the last earnings report, to check earnings headlines against.
    ticker ? getTickerEvents(ticker, { from: shiftDate(today, -35), to: shiftDate(today, 30) }).catch(() => [] as CalendarEvent[]) : Promise.resolve([] as CalendarEvent[]),
    (async (): Promise<Headline[] | null> => {
      const sym = ticker ? toAlpacaSymbol(ticker) : null;
      return sym ? getHeadlines(sym) : null;
    })(),
    // What the calendar can't see right now (e.g. CPI without a FRED key): stated, never read as "no event".
    getCalendar()
      .then((c) => ({ missing: c.missing, from: c.window.from }))
      .catch(() => ({ missing: ["Calendar unavailable right now"], from: null as string | null })),
  ]);
  // Users see what isn't covered, not setup notes ("CPI, jobs report and PPI dates: set FRED_API_KEY …").
  const calendarMissing = calendarInfo.missing.map((m) => {
    const what = m.split(":")[0].trim();
    if (/covered|unavailable/i.test(what)) return what;
    return /unavailable/i.test(m) ? `${what} unavailable right now` : `${what} aren't covered yet`;
  });
  const sectorEtf = sector ? (SECTOR_ETF[sector] ?? null) : null;
  const benchmarks = ["SPY", "QQQ", ...(sectorEtf ? [sectorEtf] : [])];
  const prices = await getReferencePrices([...(ticker ? [ticker] : []), ...benchmarks]).catch(
    () => new Map<string, ReferencePrice>(),
  );
  const realQuote = ticker ? (prices.get(ticker.toUpperCase()) ?? null) : null;
  const spy = prices.get("SPY") ?? null;
  const qqq = prices.get("QQQ") ?? null;
  const sec = sectorEtf ? (prices.get(sectorEtf) ?? null) : null;
  for (const p of [realQuote, spy, qqq, sec]) if (p) sources.add(p.source);
  // IEX's terms: credit "IEX Real-Time Price and Last Sale" wherever an IEX price is shown.
  if (usesIex([realQuote, spy, qqq, sec].map((p) => p?.source))) sources.add(IEX_ATTRIBUTION);

  const holidayToday = macroToday.some((e) => e.type === "market_holiday");
  const phase = marketPhase(holidayToday);
  const [stockMove, spyMove, qqqMove, secMoveR] = await Promise.all([
    ticker ? realMove24h(realQuote, ticker) : Promise.resolve(null),
    realMove24h(spy, "SPY"),
    realMove24h(qqq, "QQQ"),
    sectorEtf ? realMove24h(sec, sectorEtf) : Promise.resolve(null),
  ]);
  const realMove = stockMove?.pct ?? null;
  const tokenMove = lead.change24h;
  const why: { reason: Reason; rank: number }[] = [];

  // 1. Scheduled events for the stock. Earnings from the last 3 days (an after-close
  // report moves the stock the next trading day, inside the token's 24 hours); other
  // corporate actions from yesterday and today.
  const ago = (date: string) => {
    const d = Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${date}T12:00:00Z`)) / 86_400_000);
    return d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
  };
  const recentEvents = tickerEvents.filter((e) =>
    e.type === "earnings" ? e.date >= shiftDate(today, -3) && e.date <= today : e.date === today || e.date === yesterday,
  );
  for (const e of recentEvents) {
    sources.add(e.source.name);
    const evidence: Evidence[] = [{ label: eventLabel(e), source: e.source.name, url: e.source.url, at: e.startsAt }];
    let rank = e.type === "earnings" ? 100 : 90;
    let title = `${e.title} ${ago(e.date)}`;
    // A dividend lowers the price by about its cash amount: rank it by how much of the move that can explain.
    const cash = typeof e.details?.cashPerShare === "number" ? e.details.cashPerShare : null;
    if (e.type === "dividend" && cash != null && realQuote) {
      const share = (cash / realQuote.price) * 100;
      const move = Math.abs(stockMove?.pct ?? tokenMove ?? 0);
      evidence.push({ label: `Dividend $${cash.toFixed(2)} a share = ${share.toFixed(2)}% of the price`, source: e.source.name });
      if (share < 0.5 || share < move / 4) {
        rank = 20;
        title = `${e.title} ${ago(e.date)}: $${cash.toFixed(2)} a share (${share.toFixed(2)}% of the price), too small to explain most of the move`;
      }
    }
    why.push({ rank, reason: { kind: "event", title, evidence } });
  }

  // 2. Headlines about the stock (focused ones first: tagged with few tickers).
  // Feeds can carry recycled or misdated stories (e.g. a year-old "Q1 results" dated today).
  // An earnings-style headline counts only if the calendar shows a report within
  // EARNINGS_NEWS_DAYS of the headline's date; otherwise it is left out, and that is said.
  const reports = tickerEvents.filter((e) => e.type === "earnings" && e.date <= today);
  const lastReport = reports.sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
  const nearReport = (at: string) =>
    reports.some((e) => Math.abs(Date.parse(`${e.date}T12:00:00Z`) - Date.parse(at)) <= EARNINGS_NEWS_DAYS * 86_400_000);
  const tagged = (headlines ?? []).filter(
    (h) => !ticker || h.symbols.map((s) => s.toUpperCase()).includes(toAlpacaSymbol(ticker) ?? ticker.toUpperCase()),
  );
  const stale = tagged.filter((h) => EARNINGS_HEADLINE.test(h.headline) && !nearReport(h.at));
  const outdated = (h: Headline) => {
    const p = namedPeriodEnd(h.headline);
    return p && Date.parse(h.at) > p.end + PERIOD_STALE_DAYS * 86_400_000 ? p.label : null;
  };
  const news = tagged
    .filter((h) => !stale.includes(h))
    // Focused before broad, possibly-outdated last, primary sources before aggregators, then newest.
    .sort(
      (a, b) =>
        Number(a.symbols.length > 3) - Number(b.symbols.length > 3) ||
        Number(outdated(a) != null) - Number(outdated(b) != null) ||
        SOURCE_RANK(a.source) - SOURCE_RANK(b.source) ||
        b.at.localeCompare(a.at),
    )
    .slice(0, 3);
  if (news.length) {
    sources.add(NEWS_ATTRIBUTION);
    why.push({
      rank: 80,
      reason: {
        kind: "news",
        title: `${news.length} recent headline${news.length > 1 ? "s" : ""} about ${ticker} (last 48 hours)`,
        evidence: news.map((h) => {
          const old = outdated(h);
          return old
            ? {
                label: `${h.headline} (may be outdated: names ${old}, a period long before this article's date)`,
                source: `${h.source} via Alpaca`,
                url: h.url,
                at: h.at,
                flag: "may-be-outdated" as const,
              }
            : { label: h.headline, source: `${h.source} via Alpaca`, url: h.url, at: h.at };
        }),
      },
    });
  }
  const staleNote: Evidence | null = stale.length
    ? {
        label: `Left out ${stale.length} earnings headline${stale.length > 1 ? "s" : ""} that ${stale.length > 1 ? "don't" : "doesn't"} match the earnings calendar (${
          lastReport
            ? `${ticker}'s last report in the calendar was ${lastReport.date}`
            : `no ${ticker} report in the calendar${calendarInfo.from ? ` since ${calendarInfo.from}` : ""}`
        }), e.g. "${stale[0].headline}"`,
        source: `${NEWS_ATTRIBUTION}; calendar`,
      }
    : null;
  if (staleNote && news.length) why.find((w) => w.reason.kind === "news")!.reason.evidence.push(staleNote);

  // 3. Market-wide releases today (they move the whole market, not one stock).
  for (const e of macroToday.filter((m) => m.type === "macro")) {
    sources.add(e.source.name);
    why.push({
      rank: 50,
      reason: {
        kind: "event",
        title: `Market-wide release today: ${e.title}`,
        evidence: [{ label: eventLabel(e), source: e.source.name, url: e.source.url, at: e.startsAt }],
      },
    });
  }

  // 4. Market vs stock-specific, on real prices over the same window.
  if (stockMove && spyMove && stockMove.window === spyMove.window && !["SPY", "IVV", "VOO"].includes(ticker ?? "")) {
    const w = windowText(stockMove);
    const evidence: Evidence[] = [
      { label: `${ticker} ${pct(stockMove.pct)} ${w}`, source: stockMove.source, at: stockMove.at },
      { label: `S&P 500 (SPY) ${pct(spyMove.pct)} ${w}`, source: spyMove.source, at: spyMove.at },
    ];
    if (qqqMove && qqqMove.window === stockMove.window && ticker !== "QQQ") {
      evidence.push({ label: `Nasdaq-100 (QQQ) ${pct(qqqMove.pct)} ${w}`, source: qqqMove.source, at: qqqMove.at });
    }
    const secMove = secMoveR && secMoveR.window === stockMove.window ? secMoveR.pct : null;
    if (secMoveR && secMove != null) {
      evidence.push({ label: `${sector} sector (${sectorEtf}) ${pct(secMove)} ${w}`, source: secMoveR.source, at: secMoveR.at });
    }
    const diff = stockMove.pct - spyMove.pct;
    const withMarket = Math.abs(diff) <= WITH_BENCHMARK_PP;
    const withSector = !withMarket && secMove != null && Math.abs(stockMove.pct - secMove) <= WITH_BENCHMARK_PP;
    why.push({
      rank: withMarket ? 85 : withSector ? 75 : 60,
      reason: {
        kind: withMarket ? "market" : withSector ? "sector" : "stock-specific",
        title: withMarket
          ? `Moved with the market: within ${WITH_BENCHMARK_PP} point of the S&P 500`
          : withSector
            ? `Moved with its sector (${sector}), not the whole market`
            : `Moved on its own: ${Math.abs(diff).toFixed(1)} points ${diff >= 0 ? "above" : "below"} the S&P 500`,
        evidence,
      },
    });
  }

  // 5. Session: the token trades around the clock; the stock doesn't.
  if (tokenMove != null) {
    const evidence: Evidence[] = [{ label: `Token ${lead.symbol} ${pct(tokenMove)} over 24 hours`, source: "CoinGecko" }];
    if (stockMove) {
      evidence.push({ label: `Real ${ticker} ${pct(stockMove.pct)} ${windowText(stockMove)}`, source: stockMove.source, at: stockMove.at });
    }
    if (lead.gapPct != null) {
      evidence.push({ label: `Token is ${pct(lead.gapPct, 2)} vs the real price now`, source: `CoinGecko and ${realQuote?.source ?? "real price"}` });
    }
    const apart = stockMove != null && Math.abs(tokenMove - stockMove.pct) > SESSION_GAP_PP;
    if (apart) {
      why.push({
        rank: 88,
        reason: {
          kind: "session",
          title: `The token moved ${Math.abs(tokenMove - stockMove!.pct).toFixed(1)} points ${tokenMove > stockMove!.pct ? "more" : "less"} than the real stock${phase === "regular" ? "" : `; ${PHASE_TEXT[phase]}, while the token keeps trading`}`,
          evidence,
        },
      });
    } else if (phase !== "regular") {
      why.push({
        rank: 35,
        reason: {
          kind: "session",
          title: `The token tracked the real stock; ${PHASE_TEXT[phase]}, and the token keeps trading`,
          evidence,
        },
      });
    }
  }

  const noNewsOrEvent = news.length === 0 && recentEvents.length === 0;
  if (noNewsOrEvent) {
    why.push({
      rank: 30,
      reason: {
        kind: "none",
        title: headlines === null && ticker ? "News unavailable right now; no scheduled event found" : "No news or scheduled event found",
        evidence: [
          {
            label: ticker
              ? `Searched headlines for ${ticker} in the last 48 hours and its events for yesterday and today`
              : "No public ticker mapped for this token, so no news or events to search",
            source: [headlines === null ? null : NEWS_ATTRIBUTION, "calendar"].filter(Boolean).join(", "),
          },
          ...(staleNote ? [staleNote] : []),
          ...calendarMissing.map((m) => ({ label: `Calendar: ${m}`, source: "calendar" })),
        ],
      },
    });
  }

  // ---------------------------------------------------------------- what you can do
  const actions: Action[] = [];
  if (lead.gapPct != null && realQuote) {
    const above = lead.gapPct >= 0;
    actions.push({
      kind: "gap",
      title: `${lead.symbol} trades ${Math.abs(lead.gapPct).toFixed(2)}% ${above ? "above" : "below"} the real ${ticker}`,
      detail:
        phase === "regular"
          ? `Buying the token now costs ${above ? "more" : "less"} than the stock's live price (${usd(realQuote.price)}).`
          : `The stock last traded at ${usd(realQuote.price)}; ${PHASE_TEXT[phase]}, so the gap can close when it next opens.`,
      source: `CoinGecko and ${realQuote.source}`,
    });
  }
  const priced = group.tokens.filter((t) => t.price != null);
  if (priced.length > 1) {
    const withGap = priced.filter((t) => t.gapPct != null && (t.volume24h ?? 0) >= CHEAPEST_MIN_VOLUME_USD);
    const cheapest = withGap.length ? [...withGap].sort((a, b) => a.gapPct! - b.gapPct!)[0] : null;
    const mostTraded = [...priced].sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))[0];
    actions.push({
      kind: "issuer",
      title: cheapest
        ? withGap.length > 1
          ? `Cheapest of the ${withGap.length} liquid tokens: ${cheapest.symbol} (${cheapest.issuer ?? "issuer unknown"}), ${pct(cheapest.gapPct!, 2)} vs the real price`
          : `Only liquid token of ${priced.length}: ${cheapest.symbol} (${cheapest.issuer ?? "issuer unknown"}), ${pct(cheapest.gapPct!, 2)} vs the real price`
        : `${priced.length} tokens track ${ticker ?? group.name}`,
      detail: `Most traded: ${mostTraded.symbol} (${mostTraded.issuer ?? "issuer unknown"}), ${compactUsd(mostTraded.volume24h ?? 0)} in 24 hours. Liquid means at least ${compactUsd(CHEAPEST_MIN_VOLUME_USD)} traded in 24 hours. Issuers differ in who may hold them.`,
      source: "CoinGecko",
    });
  }
  const liquidity = await getLiquidity(group.key).catch(() => null);
  if (liquidity && liquidity.solana.marketsWithDepth > 0) {
    actions.push({
      kind: "liquidity",
      title: `About ${compactUsd(liquidity.solana.costToMoveUp2PctUsd)} of buying moves the Solana price up 2%`,
      detail: `Order-book depth on ${liquidity.solana.marketsWithDepth} Solana market${liquidity.solana.marketsWithDepth > 1 ? "s" : ""}; ${compactUsd(liquidity.solana.costToMoveDown2PctUsd)} of selling moves it down 2%.`,
      source: "CoinGecko",
    });
  }
  const next = tickerEvents
    .filter((e) => e.date > today && e.details?.reported !== "yes" && (e.type === "earnings" || e.type === "dividend" || e.type === "split"))
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  if (next) {
    const days = Math.round((Date.parse(`${next.date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
    actions.push({
      kind: "upcoming",
      title: `${next.title} in ${days} day${days === 1 ? "" : "s"}`,
      detail: eventLabel(next),
      source: next.source.name,
      href: next.source.url,
    });
  }
  actions.push(
    { kind: "link", title: "Simulate a portfolio with it", href: `/simulate?add=${encodeURIComponent(lead.id)}` },
    { kind: "link", title: "Where to buy", href: `/asset/${encodeURIComponent(lead.id)}` },
  );

  return {
    rwaId: group.key,
    name: group.name,
    ticker,
    token: { coinId: lead.id, symbol: lead.symbol, issuer: lead.issuer, price: lead.price, change24hPct: tokenMove },
    real: realQuote
      ? {
          price: realQuote.price,
          changePct: realMove,
          changeWindow: stockMove?.window ?? null,
          session: realQuote.session,
          asOf: realQuote.asOf,
          source: realQuote.source,
        }
      : null,
    why: why.sort((a, b) => b.rank - a.rank).map((w) => w.reason),
    noNewsOrEvent,
    whatYouCanDo: actions,
    disclaimer: DISCLAIMER,
    sources: [...sources],
    builtAt: new Date().toISOString(),
  };
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
const sectorOf = cached(sectorOfUncached, "sectorOf", 86_400);
export const explainMover = cached(explainMoverUncached, "explainMover", 300);
