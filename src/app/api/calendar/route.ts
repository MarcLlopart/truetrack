import type { NextRequest } from "next/server";
import { connection } from "next/server";

import { getCalendar, type CalendarEventType } from "@/lib/calendar";
import { rateLimit } from "@/lib/rate-limit";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = new Set<CalendarEventType>(["earnings", "dividend", "split", "macro", "market_holiday", "market_half_day"]);
const IMPORTANCE = new Set(["high", "medium", "low"]);

/**
 * GET /api/calendar?from=YYYY-MM-DD&to=YYYY-MM-DD&ticker=TSLA&types=earnings,macro&importance=high
 * Key dates that move markets: earnings, dividends, splits, macro releases,
 * US market holidays. All filters optional; the window is clipped to the
 * cached range (35 days back to 60 days ahead, New York dates). Default:
 * today to 14 days ahead.
 */
export async function GET(request: NextRequest) {
  await connection();
  const limited = rateLimit(request, "calendar", 30);
  if (limited) return limited;

  const p = request.nextUrl.searchParams;
  const from = p.get("from");
  const to = p.get("to");
  const ticker = p.get("ticker")?.trim().toUpperCase() || null;
  const types = p.get("types")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
  const importance = p.get("importance")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) {
    return Response.json({ error: "from and to must be YYYY-MM-DD." }, { status: 400 });
  }
  if (ticker && !/^[A-Z0-9][A-Z0-9.\-]{0,9}$/.test(ticker)) {
    return Response.json({ error: "Invalid ticker." }, { status: 400 });
  }
  if (types && !types.every((t) => TYPES.has(t as CalendarEventType))) {
    return Response.json({ error: `types must be from: ${[...TYPES].join(", ")}.` }, { status: 400 });
  }
  if (importance && !importance.every((i) => IMPORTANCE.has(i))) {
    return Response.json({ error: "importance must be from: high, medium, low." }, { status: 400 });
  }

  try {
    const cal = await getCalendar();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
    const start = from ?? today;
    const end = to ?? new Date(Date.parse(`${today}T12:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    const events = cal.events.filter(
      (e) =>
        e.date >= start &&
        e.date <= end &&
        (!ticker || e.tickers.includes(ticker)) &&
        (!types || types.includes(e.type)) &&
        (!importance || importance.includes(e.importance)),
    );
    return Response.json(
      {
        events,
        window: { from: start < cal.window.from ? cal.window.from : start, to: end > cal.window.to ? cal.window.to : end },
        today,
        sources: cal.sources,
        missing: cal.missing,
        importanceRule: cal.importanceRule,
        attribution:
          "Earnings: Yahoo Finance. Dividends, splits and market calendar: Alpaca. FOMC: Federal Reserve. GDP and PCE: U.S. Bureau of Economic Analysis. Listed tokens: data provided by CoinGecko.",
        fetchedAt: cal.fetchedAt,
      },
      { headers: { "cache-control": "public, s-maxage=900, stale-while-revalidate=3600" } },
    );
  } catch (error) {
    console.error("GET /api/calendar failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not load the calendar right now. Try again shortly." }, { status: 502 });
  }
}
