import "server-only";

/**
 * Alpaca market data (free Basic plan: IEX feed only), the primary source of
 * real US stock prices. Keys are server-only (ALPACA_API_KEY_ID,
 * ALPACA_API_SECRET_KEY in .env.local). Without keys every function returns
 * nothing and callers fall back to Yahoo Finance.
 *
 * IEX is one exchange (a few percent of US volume), so its last trade can be
 * minutes old on thinly traded names, and its daily bars are IEX-only (their
 * close can differ from the official close by ~0.1%). reference.ts decides
 * when an IEX price is fresh enough to use.
 */

const DATA_BASE = "https://data.alpaca.markets/v2";
/** The calendar is on the trading API; the keys come from a paper account. */
const TRADING_BASE = process.env.ALPACA_TRADING_BASE_URL?.trim() || "https://paper-api.alpaca.markets/v2";
const SNAPSHOT_BATCH = 100;
const ET = "America/New_York";

function headers(): Record<string, string> | null {
  const id = process.env.ALPACA_API_KEY_ID?.trim();
  const secret = process.env.ALPACA_API_SECRET_KEY?.trim();
  if (!id || !secret) return null;
  return { accept: "application/json", "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret };
}

export function alpacaConfigured(): boolean {
  return headers() !== null;
}

async function get<T>(url: string): Promise<T> {
  const h = headers();
  if (!h) throw new Error("Alpaca keys are not set");
  const res = await fetch(url, { headers: h, cache: "no-store" });
  if (!res.ok) throw new Error(`Alpaca ${new URL(url).pathname} failed with HTTP ${res.status}`);
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Symbols
// ---------------------------------------------------------------------------

/** Alpaca symbol for a Yahoo-style US ticker ("BRK-B" -> "BRK.B"); null for non-US listings ("0700.HK"). */
export function toAlpacaSymbol(ticker: string): string | null {
  const t = ticker.trim().toUpperCase();
  if (/^[A-Z]{1,5}$/.test(t)) return t;
  const cls = t.match(/^([A-Z]{1,5})[-.]([A-Z])$/);
  return cls ? `${cls[1]}.${cls[2]}` : null;
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

type Bar = { c: number; t: string };
type RawSnapshot = {
  latestTrade?: { p: number; t: string } | null;
  dailyBar?: Bar | null;
  prevDailyBar?: Bar | null;
};

export type AlpacaSnapshot = {
  symbol: string;
  price: number;
  /** Trade time, unix ms. */
  time: number;
  dailyBar: { close: number; date: string } | null;
  prevDailyBar: { close: number; date: string } | null;
};

const bar = (b: Bar | null | undefined) =>
  b && Number.isFinite(b.c) && b.c > 0 ? { close: b.c, date: etDate(Date.parse(b.t)) } : null;

/** Latest IEX trade and daily bars per Alpaca symbol. Unknown symbols are simply absent. */
export async function getAlpacaSnapshots(symbols: string[]): Promise<Map<string, AlpacaSnapshot>> {
  const out = new Map<string, AlpacaSnapshot>();
  const unique = [...new Set(symbols)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += SNAPSHOT_BATCH) batches.push(unique.slice(i, i + SNAPSHOT_BATCH));
  const results = await Promise.all(
    batches.map((b) =>
      get<Record<string, RawSnapshot | null>>(
        `${DATA_BASE}/stocks/snapshots?feed=iex&symbols=${b.map(encodeURIComponent).join(",")}`,
      ),
    ),
  );
  for (const res of results) {
    for (const [symbol, s] of Object.entries(res)) {
      const trade = s?.latestTrade;
      const time = trade ? Date.parse(trade.t) : NaN;
      if (!trade || !Number.isFinite(trade.p) || trade.p <= 0 || !Number.isFinite(time)) continue;
      out.set(symbol, {
        symbol,
        price: trade.p,
        time,
        dailyBar: bar(s?.dailyBar),
        prevDailyBar: bar(s?.prevDailyBar),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// US market calendar and sessions
// ---------------------------------------------------------------------------

/** One US trading day; times are minutes after midnight New York time. */
export type TradingDay = { date: string; preOpen: number; open: number; close: number; postClose: number };

const minutes = (hhmm: string) => {
  const s = hhmm.replace(":", "");
  return Number(s.slice(0, 2)) * 60 + Number(s.slice(2, 4));
};

/** New York calendar date (YYYY-MM-DD) of a time. */
export function etDate(ms: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: ET, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
}

/** Minutes after midnight, New York time. */
function etMinutes(ms: number): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: ET, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

const CALENDAR_TTL_MS = 6 * 3600_000;
let calendarCache: { days: Map<string, TradingDay>; expires: number } | null = null;

/** Weekday rule (04:00 / 09:30 / 16:00 / 20:00 ET) when the calendar can't be read; ignores holidays. */
function weekdayFallback(date: string): TradingDay | null {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (dow === 0 || dow === 6) return null;
  return { date, preOpen: 240, open: 570, close: 960, postClose: 1200 };
}

/** US trading days around today (holidays and half days included), from Alpaca's calendar. */
export async function getTradingCalendar(): Promise<Map<string, TradingDay> | null> {
  if (calendarCache && calendarCache.expires > Date.now()) return calendarCache.days;
  if (!headers()) return null;
  try {
    const start = etDate(Date.now() - 10 * 86_400_000);
    const end = etDate(Date.now() + 3 * 86_400_000);
    const rows = await get<{ date: string; open: string; close: string; session_open: string; session_close: string }[]>(
      `${TRADING_BASE}/calendar?start=${start}&end=${end}`,
    );
    const days = new Map<string, TradingDay>();
    for (const r of rows) {
      days.set(r.date, {
        date: r.date,
        preOpen: minutes(r.session_open),
        open: minutes(r.open),
        close: minutes(r.close),
        postClose: minutes(r.session_close),
      });
    }
    calendarCache = { days, expires: Date.now() + CALENDAR_TTL_MS };
    return days;
  } catch (error) {
    console.warn("Alpaca calendar unavailable; using the weekday rule:", error instanceof Error ? error.message : error);
    return null;
  }
}

export type MarketSession = "pre" | "regular" | "post" | "closed";

export function sessionAt(ms: number, calendar: Map<string, TradingDay> | null): MarketSession {
  const date = etDate(ms);
  const day = calendar ? (calendar.get(date) ?? null) : weekdayFallback(date);
  if (!day) return "closed";
  const m = etMinutes(ms);
  if (m < day.preOpen || m >= day.postClose) return "closed";
  if (m < day.open) return "pre";
  if (m < day.close) return "regular";
  return "post";
}

/** The latest trading day whose extended session has started, and the one before it. */
export function recentTradingDays(now: number, calendar: Map<string, TradingDay> | null): string[] {
  const out: string[] = [];
  for (let i = 0; i < 10 && out.length < 2; i++) {
    const ms = now - i * 86_400_000;
    const date = etDate(ms);
    const day = calendar ? (calendar.get(date) ?? null) : weekdayFallback(date);
    if (!day) continue;
    if (i === 0 && etMinutes(now) < day.preOpen) continue; // today hasn't started yet
    out.push(date);
  }
  return out;
}
