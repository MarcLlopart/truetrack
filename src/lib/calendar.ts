import "server-only";

import { cached } from "@/lib/cache";
import YahooFinance from "yahoo-finance2";

import { alpacaConfigured, etDate, getCorporateActions, getTradingDaysBetween, toAlpacaSymbol } from "./alpaca";
import { getSolanaTokenizedAssets } from "./coingecko";

/**
 * Key dates that move markets, from official or licensed sources only:
 * - Earnings: Yahoo Finance quote fields (next and last earnings date, with
 *   Yahoo's own "estimate" flag), batched for every listed underlying.
 * - Dividends and splits: Alpaca corporate actions (US listings).
 * - FOMC: the Federal Reserve's FOMC calendar page (dates only; the page
 *   gives no times).
 * - GDP, PCE (Personal Income and Outlays) and other BEA releases: BEA's
 *   official release-schedule calendar (ICS), with times.
 * - CPI, jobs report (Employment Situation), PPI: FRED release dates, only
 *   when FRED_API_KEY is set (BLS blocks automated access to its schedule).
 * - US market holidays and half days: Alpaca's trading calendar.
 * Only dates, times and values a source states are shown: no consensus
 * forecasts, no causes, no news.
 *
 * Importance: see IMPORTANCE_RULE (also returned with the data).
 */

export type CalendarEventType = "earnings" | "dividend" | "split" | "macro" | "market_holiday" | "market_half_day";

export type CalendarEvent = {
  id: string;
  type: CalendarEventType;
  title: string;
  /** New York calendar date, YYYY-MM-DD. */
  date: string;
  /** ISO UTC, when a time is known. */
  startsAt: string | null;
  /** "08:30" New York time, or null when only the date is known. */
  timeET: string | null;
  /** Earnings timing relative to the US regular session. */
  timing: "before_open" | "during_market" | "after_close" | null;
  /** Underlying tickers affected; [] for market-wide events. */
  tickers: string[];
  /** Our Solana tokens of those tickers. */
  tokens: { coinId: string; symbol: string; issuer: string | null }[];
  importance: "high" | "medium" | "low";
  status: "confirmed" | "estimated";
  /** Values stated by the source (split ratio, dividend amount...). Never invented. */
  details: Record<string, string | number | null>;
  source: { name: string; url: string };
};

export type CalendarSource = { name: string; url: string; used: boolean; note?: string };

export type CalendarData = {
  events: CalendarEvent[];
  /** Every source, whether it answered, and why not. */
  sources: CalendarSource[];
  /** Kinds of events not covered right now, worded for users (setup hints go to the server log). */
  missing: string[];
  window: { from: string; to: string };
  importanceRule: string;
  fetchedAt: string;
};

export const IMPORTANCE_RULE =
  "High: FOMC rate decisions, CPI, jobs report (Employment Situation), PCE (Personal Income and Outlays), GDP, stock splits, and earnings of stocks whose tokens trade at least $1M a day on Solana. Medium: other earnings, PPI, special dividends, US market holidays and half days. Low: regular dividends and other BEA releases.";

const LIQUID_USD = 1_000_000;
const ET = "America/New_York";
const DAY = 86_400_000;

const FED_URL = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";
const BEA_ICS = "https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics";
const BEA_URL = "https://www.bea.gov/news/schedule";
const FRED_URL = "https://fred.stlouisfed.org/releases";
const ALPACA_CA_URL = "https://docs.alpaca.markets/docs/corporate-actions-1";
const ALPACA_CAL_URL = "https://docs.alpaca.markets/reference/getcalendar-1";
/** Official pages block requests without a browser-like agent; identify ourselves plainly. */
const UA = "Mozilla/5.0 (compatible; truetrack/0.1; +https://github.com/MarcLlopart/truetrack)";

const yahoo = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

// ---------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------

function etParts(ms: number): { date: string; time: string; minutes: number } {
  const t = new Intl.DateTimeFormat("en-GB", { timeZone: ET, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
  const [h, m] = t.split(":").map(Number);
  return { date: etDate(ms), time: t, minutes: h * 60 + m };
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

function todayET(): string {
  return etDate(Date.now());
}

const toMs = (v: unknown): number | null => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return v > 1e12 ? v : v * 1000;
  if (typeof v === "string") {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};

// ---------------------------------------------------------------------------
// Listed underlyings
// ---------------------------------------------------------------------------

type Underlying = {
  ticker: string;
  name: string;
  liquid: boolean;
  tokens: CalendarEvent["tokens"];
};

async function underlyings(): Promise<Map<string, Underlying>> {
  const assets = await getSolanaTokenizedAssets();
  const map = new Map<string, Underlying>();
  const volume = new Map<string, number>();
  for (const a of assets) {
    if (!a.ticker || a.privateCompany) continue;
    const t = a.ticker.toUpperCase();
    const u = map.get(t) ?? { ticker: t, name: a.name.replace(/\s*\(.*\)\s*$/, "").replace(/\s*xStocks?$/i, ""), liquid: false, tokens: [] };
    u.tokens.push({ coinId: a.id, symbol: a.symbol, issuer: a.issuer });
    map.set(t, u);
    volume.set(t, (volume.get(t) ?? 0) + (a.volume24h ?? 0));
  }
  for (const [t, u] of map) u.liquid = (volume.get(t) ?? 0) >= LIQUID_USD;
  return map;
}

// ---------------------------------------------------------------------------
// Earnings (Yahoo Finance)
// ---------------------------------------------------------------------------

type YahooEarningsQuote = {
  symbol: string;
  shortName?: string;
  earningsTimestamp?: unknown;
  earningsTimestampStart?: unknown;
  earningsTimestampEnd?: unknown;
  isEarningsDateEstimate?: boolean;
  dividendDate?: unknown;
};

function timingOf(minutes: number): CalendarEvent["timing"] {
  if (minutes < 9 * 60 + 30) return "before_open";
  if (minutes >= 16 * 60) return "after_close";
  return "during_market";
}

async function earningsEvents(under: Map<string, Underlying>): Promise<{ events: CalendarEvent[]; quotes: YahooEarningsQuote[] }> {
  const tickers = [...under.keys()];
  const quotes: YahooEarningsQuote[] = [];
  for (let i = 0; i < tickers.length; i += 100) {
    const batch = (await yahoo.quote(tickers.slice(i, i + 100), {}, { validateResult: false })) as YahooEarningsQuote[] | YahooEarningsQuote;
    quotes.push(...(Array.isArray(batch) ? batch : [batch]));
  }
  const events: CalendarEvent[] = [];
  for (const q of quotes) {
    const u = under.get(q.symbol.toUpperCase());
    if (!u) continue;
    const add = (ms: number | null, status: CalendarEvent["status"], range: number | null) => {
      if (ms == null) return;
      const p = etParts(ms);
      // Yahoo keeps a just-reported date in its "next" field until it rolls forward: label by time, not by field.
      const reported = ms <= Date.now();
      events.push({
        id: `earnings:${u.ticker}:${p.date}`,
        type: "earnings",
        title: `${q.shortName ?? u.name} earnings${reported ? " (reported)" : ""}`,
        date: p.date,
        startsAt: new Date(ms).toISOString(),
        timeET: p.time,
        timing: timingOf(p.minutes),
        tickers: [u.ticker],
        tokens: u.tokens,
        importance: u.liquid ? "high" : "medium",
        status: reported ? "confirmed" : status,
        details: { reported: reported ? "yes" : "no", ...(range != null ? { windowEndsOn: etDate(range) } : {}) },
        source: { name: "Yahoo Finance", url: `https://finance.yahoo.com/quote/${encodeURIComponent(u.ticker)}` },
      });
    };
    const last = toMs(q.earningsTimestamp);
    const start = toMs(q.earningsTimestampStart);
    const end = toMs(q.earningsTimestampEnd);
    const range = start != null && end != null && etDate(end) !== etDate(start) ? end : null;
    if (start != null) add(start, q.isEarningsDateEstimate || range != null ? "estimated" : "confirmed", range);
    if (last != null && (start == null || etDate(last) !== etDate(start))) add(last, "confirmed", null);
  }
  return { events, quotes };
}

// ---------------------------------------------------------------------------
// Dividends and splits (Alpaca)
// ---------------------------------------------------------------------------

async function corporateActionEvents(under: Map<string, Underlying>, from: string, to: string): Promise<CalendarEvent[]> {
  const bySymbol = new Map<string, Underlying>();
  for (const u of under.values()) {
    const s = toAlpacaSymbol(u.ticker);
    if (s) bySymbol.set(s, u);
  }
  const { dividends, splits } = await getCorporateActions([...bySymbol.keys()], from, to);
  const events: CalendarEvent[] = [];
  for (const d of dividends) {
    const u = bySymbol.get(d.symbol);
    if (!u) continue;
    events.push({
      id: `dividend:${u.ticker}:${d.exDate}`,
      type: "dividend",
      title: `${u.name} ${d.special ? "special dividend" : "dividend"} (ex-date)`,
      date: d.exDate,
      startsAt: null,
      timeET: null,
      timing: null,
      tickers: [u.ticker],
      tokens: u.tokens,
      importance: d.special ? "medium" : "low",
      status: "confirmed",
      details: { cashPerShare: d.rate, recordDate: d.recordDate, payableDate: d.payableDate },
      source: { name: "Alpaca corporate actions", url: ALPACA_CA_URL },
    });
  }
  for (const s of splits) {
    const u = bySymbol.get(s.symbol);
    if (!u) continue;
    events.push({
      id: `split:${u.ticker}:${s.exDate}`,
      type: "split",
      title: `${u.name} ${s.kind === "forward" ? "stock split" : "reverse split"} ${s.newRate}-for-${s.oldRate}`,
      date: s.exDate,
      startsAt: null,
      timeET: null,
      timing: null,
      tickers: [u.ticker],
      tokens: u.tokens,
      importance: "high",
      status: "confirmed",
      details: { newShares: s.newRate, oldShares: s.oldRate, kind: s.kind },
      source: { name: "Alpaca corporate actions", url: ALPACA_CA_URL },
    });
  }
  return events;
}

/** Without Alpaca: Yahoo's next dividend payment date (no amount, no ex-date). */
function yahooDividendEvents(quotes: YahooEarningsQuote[], under: Map<string, Underlying>): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const q of quotes) {
    const u = under.get(q.symbol.toUpperCase());
    const ms = toMs(q.dividendDate);
    if (!u || ms == null) continue;
    const date = new Date(ms).toISOString().slice(0, 10); // Yahoo stamps the payment date at 00:00 UTC
    out.push({
      id: `dividend:${u.ticker}:${date}`,
      type: "dividend",
      title: `${u.name} dividend payment date`,
      date,
      startsAt: null,
      timeET: null,
      timing: null,
      tickers: [u.ticker],
      tokens: u.tokens,
      importance: "low",
      status: "confirmed",
      details: {},
      source: { name: "Yahoo Finance", url: `https://finance.yahoo.com/quote/${encodeURIComponent(u.ticker)}` },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Macro: FOMC (Federal Reserve), BEA, FRED
// ---------------------------------------------------------------------------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

async function fomcEvents(): Promise<CalendarEvent[]> {
  const res = await fetch(FED_URL, { headers: { "user-agent": UA }, cache: "no-store" });
  if (!res.ok) throw new Error(`Fed FOMC calendar HTTP ${res.status}`);
  const html = await res.text();
  const events: CalendarEvent[] = [];
  const yearRe = /(\d{4}) FOMC Meetings/g;
  const starts = [...html.matchAll(yearRe)].map((m) => ({ year: Number(m[1]), at: m.index ?? 0 }));
  starts.forEach(({ year, at }, i) => {
    const block = html.slice(at, starts[i + 1]?.at ?? html.length);
    const re = /fomc-meeting__month[^>]*>\s*<strong>([^<]+)<\/strong>[\s\S]*?fomc-meeting__date[^>]*>([^<]+)</g;
    for (const m of block.matchAll(re)) {
      const monthText = m[1].trim(); // e.g. "December" or "Apr/May"
      const dates = m[2].trim(); // e.g. "8-9*" or "30-1"
      const sep = dates.includes("*");
      const days = dates.replace("*", "").split("-").map((d) => Number(d.trim()));
      if (!days.every(Number.isFinite)) continue;
      const monthNames = monthText.split("/").map((s) => s.trim());
      const lastMonth = monthNames[monthNames.length - 1];
      const mi = MONTHS.findIndex((n) => n.startsWith(lastMonth.slice(0, 3)));
      if (mi < 0) continue;
      const day = days[days.length - 1];
      const date = `${year}-${String(mi + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      events.push({
        id: `macro:fomc:${date}`,
        type: "macro",
        title: "FOMC rate decision",
        date,
        startsAt: null,
        timeET: null,
        timing: null,
        tickers: [],
        tokens: [],
        importance: "high",
        status: "confirmed",
        details: { meeting: `${monthText} ${dates.replace("*", "")}, ${year}`, summaryOfEconomicProjections: sep ? "yes" : "no" },
        source: { name: "Federal Reserve", url: FED_URL },
      });
    }
  });
  return events;
}

/** BEA releases worth a "key date": importance by release name. */
function beaImportance(title: string): CalendarEvent["importance"] | null {
  if (/^GDP \((Advance|Second|Third)/i.test(title) || /^Gross Domestic Product/i.test(title)) return "high";
  if (/^Personal Income and Outlays/i.test(title)) return "high";
  if (/^U\.S\. International Trade in Goods and Services/i.test(title)) return "low";
  if (/^(U\.S\. International Transactions|Personal Income by State|GDP by State|GDP by County)/i.test(title)) return "low";
  return null; // regional and niche releases are left out
}

async function beaEvents(): Promise<CalendarEvent[]> {
  const res = await fetch(BEA_ICS, { headers: { "user-agent": UA }, cache: "no-store" });
  if (!res.ok) throw new Error(`BEA schedule HTTP ${res.status}`);
  const text = (await res.text()).replace(/\r?\n[ \t]/g, "");
  const events: CalendarEvent[] = [];
  for (const block of text.split("BEGIN:VEVENT").slice(1)) {
    const summary = block.match(/^SUMMARY[^:\n]*:(.*)$/m)?.[1]?.replace(/\\,/g, ",").replace(/\\;/g, ";").trim();
    const dt = block.match(/^DTSTART[^:\n]*:(\d{8}T\d{6}Z)$/m)?.[1];
    if (!summary || !dt) continue;
    const importance = beaImportance(summary);
    if (!importance) continue;
    const ms = Date.UTC(+dt.slice(0, 4), +dt.slice(4, 6) - 1, +dt.slice(6, 8), +dt.slice(9, 11), +dt.slice(11, 13));
    const p = etParts(ms);
    const isPce = /^Personal Income and Outlays/i.test(summary);
    events.push({
      id: `macro:bea:${p.date}:${summary.slice(0, 40)}`,
      type: "macro",
      title: isPce ? `PCE inflation: ${summary}` : summary,
      date: p.date,
      startsAt: new Date(ms).toISOString(),
      timeET: p.time,
      timing: null,
      tickers: [],
      tokens: [],
      importance,
      status: "confirmed",
      details: {},
      source: { name: "U.S. Bureau of Economic Analysis", url: BEA_URL },
    });
  }
  return events;
}

const FRED_RELEASES: { id: number; title: string; importance: CalendarEvent["importance"] }[] = [
  { id: 10, title: "CPI (Consumer Price Index)", importance: "high" },
  { id: 50, title: "Jobs report (Employment Situation)", importance: "high" },
  { id: 46, title: "PPI (Producer Price Index)", importance: "medium" },
];

/** CPI, jobs and PPI release dates from FRED (dates only), when FRED_API_KEY is set. */
async function fredEvents(from: string): Promise<CalendarEvent[]> {
  const key = process.env.FRED_API_KEY?.trim();
  if (!key) return [];
  const events: CalendarEvent[] = [];
  for (const r of FRED_RELEASES) {
    const url = new URL("https://api.stlouisfed.org/fred/release/dates");
    url.searchParams.set("release_id", String(r.id));
    url.searchParams.set("realtime_start", from);
    url.searchParams.set("realtime_end", "9999-12-31");
    url.searchParams.set("include_release_dates_with_no_data", "true");
    url.searchParams.set("sort_order", "asc");
    url.searchParams.set("file_type", "json");
    url.searchParams.set("api_key", key);
    const res = await fetch(url, { cache: "no-store" });
    // Never log the URL: it carries the key.
    if (!res.ok) throw new Error(`FRED release ${r.id} HTTP ${res.status}`);
    const body = (await res.json()) as { release_dates?: { date: string }[] };
    for (const d of body.release_dates ?? []) {
      events.push({
        id: `macro:fred:${r.id}:${d.date}`,
        type: "macro",
        title: r.title,
        date: d.date,
        startsAt: null,
        timeET: null,
        timing: null,
        tickers: [],
        tokens: [],
        importance: r.importance,
        status: "confirmed",
        details: {},
        source: { name: "FRED, Federal Reserve Bank of St. Louis", url: `${FRED_URL}/${r.id}` },
      });
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// Market holidays and half days (Alpaca calendar)
// ---------------------------------------------------------------------------

async function marketDayEvents(from: string, to: string): Promise<CalendarEvent[]> {
  const days = await getTradingDaysBetween(from, to);
  const open = new Map(days.map((d) => [d.date, d]));
  const events: CalendarEvent[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;
    const d = open.get(date);
    const base = { timing: null, tickers: [], tokens: [], importance: "medium" as const, status: "confirmed" as const, source: { name: "Alpaca trading calendar", url: ALPACA_CAL_URL } };
    if (!d) {
      events.push({ ...base, id: `market:closed:${date}`, type: "market_holiday", title: "US stock market closed (holiday)", date, startsAt: null, timeET: null, details: {} });
    } else if (d.close < 16 * 60) {
      const hh = String(Math.floor(d.close / 60)).padStart(2, "0");
      const mm = String(d.close % 60).padStart(2, "0");
      events.push({ ...base, id: `market:half:${date}`, type: "market_half_day", title: `US stock market closes early (${hh}:${mm} ET)`, date, startsAt: null, timeET: `${hh}:${mm}`, details: { closeET: `${hh}:${mm}` } });
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// Assembly
// ---------------------------------------------------------------------------

/**
 * The full calendar from 35 days ago to 60 days ahead (New York dates), so
 * "reported N days ago" earnings stay visible for a month. Cached for an hour.
 */
export async function getCalendar(): Promise<CalendarData> {
  return buildCalendar(CALENDAR_VERSION);
}

/**
 * Bump when the calendar's window or contents change: the version is part of
 * the cache key, so old cached entries stop being served at once.
 */
const CALENDAR_VERSION = 3;

async function buildCalendarUncached(version: number): Promise<CalendarData> {
  void version;

  const from = addDays(todayET(), -35);
  const to = addDays(todayET(), 60);
  const sources: CalendarSource[] = [];
  const missing: string[] = [];
  const events: CalendarEvent[] = [];

  const run = async (name: string, url: string, job: () => Promise<CalendarEvent[]>, note?: string) => {
    try {
      events.push(...(await job()));
      sources.push({ name, url, used: true, ...(note ? { note } : {}) });
    } catch (error) {
      console.warn(`Calendar: ${name} unavailable:`, error instanceof Error ? error.message : error);
      sources.push({ name, url, used: false, note: "unavailable right now" });
      missing.push(`${name} is unavailable right now`);
    }
  };

  let under = new Map<string, Underlying>();
  try {
    under = await underlyings();
  } catch (error) {
    console.warn("Calendar: asset list unavailable:", error instanceof Error ? error.message : error);
    missing.push("Earnings, dividends and splits are unavailable right now");
  }

  let quotes: YahooEarningsQuote[] = [];
  const hasAlpaca = alpacaConfigured();
  await Promise.all([
    under.size
      ? run("Yahoo Finance (earnings dates)", "https://finance.yahoo.com/calendar/earnings", async () => {
          const r = await earningsEvents(under);
          quotes = r.quotes;
          return r.events;
        })
      : Promise.resolve(),
    under.size && hasAlpaca
      ? run("Alpaca corporate actions (dividends, splits)", ALPACA_CA_URL, () => corporateActionEvents(under, from, to))
      : Promise.resolve(),
    run("Federal Reserve FOMC calendar", FED_URL, fomcEvents, "Dates only: the Fed's calendar page gives no times"),
    run("U.S. Bureau of Economic Analysis release schedule", BEA_URL, beaEvents),
    process.env.FRED_API_KEY?.trim()
      ? run("FRED release dates (CPI, jobs report, PPI)", FRED_URL, () => fredEvents(from), "Dates only")
      : Promise.resolve(),
    hasAlpaca ? run("Alpaca trading calendar (holidays, half days)", ALPACA_CAL_URL, () => marketDayEvents(from, to)) : Promise.resolve(),
  ]);

  if (!hasAlpaca) {
    missing.push("Stock splits, dividend amounts and US market holidays aren't covered right now");
    console.info("Calendar: set ALPACA_API_KEY_ID and ALPACA_API_SECRET_KEY to add splits, dividends and market holidays");
    if (quotes.length) events.push(...yahooDividendEvents(quotes, under));
  }
  if (!process.env.FRED_API_KEY?.trim()) {
    missing.push("CPI, jobs report and PPI dates aren't covered yet");
    console.info("Calendar: set FRED_API_KEY to add CPI, jobs report and PPI dates (BLS blocks automated access to its own schedule)");
  }

  const inWindow = events.filter((e) => e.date >= from && e.date <= to);
  // One event per id (e.g. a dividend from two sources), earliest-known time first.
  const unique = [...new Map(inWindow.map((e) => [e.id, e])).values()];
  unique.sort((a, b) => a.date.localeCompare(b.date) || (a.timeET ?? "99").localeCompare(b.timeET ?? "99") || a.title.localeCompare(b.title));

  return { events: unique, sources, missing, window: { from, to }, importanceRule: IMPORTANCE_RULE, fetchedAt: new Date().toISOString() };
}

function inRange(e: CalendarEvent, from: string, to: string) {
  return e.date >= from && e.date <= to;
}

/** Earnings, dividends and splits for one underlying ticker. Default window: yesterday .. +30 days (New York). */
export async function getTickerEvents(ticker: string, opts: { from?: string; to?: string } = {}): Promise<CalendarEvent[]> {
  const t = ticker.trim().toUpperCase();
  const from = opts.from ?? addDays(todayET(), -1);
  const to = opts.to ?? addDays(todayET(), 30);
  const { events } = await getCalendar();
  return events.filter((e) => e.tickers.includes(t) && inRange(e, from, to));
}

/** Macro releases plus US market holidays and half days. Default window: today (New York). */
export async function getMacroEvents(opts: { from?: string; to?: string } = {}): Promise<CalendarEvent[]> {
  const from = opts.from ?? todayET();
  const to = opts.to ?? from;
  const { events } = await getCalendar();
  return events.filter((e) => (e.type === "macro" || e.type === "market_holiday" || e.type === "market_half_day") && inRange(e, from, to));
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
const buildCalendar = cached(buildCalendarUncached, "buildCalendar", 3600);
