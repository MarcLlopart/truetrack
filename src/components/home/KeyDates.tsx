import Link from "next/link";
import { connection } from "next/server";

import { type CalendarData, type CalendarEvent, getCalendar } from "@/lib/calendar";

import { utcTime } from "../ui/fmt";

const DAYS_AHEAD = 14;
const MAX_ROWS = 7;
const TIMING: Record<NonNullable<CalendarEvent["timing"]>, string> = {
  before_open: "before the open",
  during_market: "during market hours",
  after_close: "after the close",
};
const TYPE_LABEL: Record<CalendarEvent["type"], string> = {
  earnings: "Earnings",
  dividend: "Dividend",
  split: "Split",
  macro: "Economy",
  market_holiday: "Market closed",
  market_half_day: "Half day",
};

/** "Tue 9 Dec" from a New York YYYY-MM-DD date (no time zone shift: it's a calendar date). */
function dayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** When, as precisely as the source states it, and never more precisely. */
function when(e: CalendarEvent): string {
  if (e.timeET) return `${e.timeET} ET`;
  if (e.timing) return TIMING[e.timing];
  return "time not announced";
}

/** Settles with null after `ms`, so a slow calendar never holds up the rail. */
async function calendarOrNull(ms: number): Promise<CalendarData | null> {
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), ms));
  try {
    return await Promise.race([getCalendar(), timeout]);
  } catch (error) {
    console.error("Key dates: calendar unavailable", error);
    return null;
  }
}

/**
 * Key dates: the next two weeks of high- and medium-importance events from
 * the data layer's calendar (earnings, splits, economy, market closures).
 * Every row shows only what its source states; sources are credited below.
 */
export async function KeyDates({ fullCalendarLink = true }: { fullCalendarLink?: boolean } = {}) {
  await connection();
  const cal = await calendarOrNull(8000);
  if (!cal) {
    return (
      <div className="card card-pad">
        <h2 className="h3">Key dates</h2>
        <p className="small ink2" style={{ marginTop: 6 }}>
          The calendar is unavailable right now. Try again in a minute.
        </p>
      </div>
    );
  }

  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const end = addDays(today, DAYS_AHEAD);
  const upcoming = cal.events.filter((e) => e.date >= today && e.date <= end);
  const rank = { high: 0, medium: 1, low: 2 } as const;
  const shown = upcoming
    .filter((e) => e.importance !== "low")
    .sort((a, b) => a.date.localeCompare(b.date) || rank[a.importance] - rank[b.importance] || (a.timeET ?? "99").localeCompare(b.timeET ?? "99"))
    .slice(0, MAX_ROWS);
  const hiddenLow = upcoming.filter((e) => e.importance === "low").length;
  const hiddenMore = upcoming.filter((e) => e.importance !== "low").length - shown.length;
  const used = cal.sources.filter((s) => s.used);

  return (
    <div className="card card-pad key-dates">
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <h2 className="h3">Key dates</h2>
        <span className="small muted">next {DAYS_AHEAD} days</span>
      </div>

      {shown.length ? (
        <ul className="kd-list">
          {shown.map((e) => (
            <li key={e.id} className="kd-row">
              <span className="kd-date">{dayLabel(e.date)}</span>
              <span className="kd-main">
                <span className="kd-title">
                  {e.title}
                  {e.status === "estimated" ? <span className="badge watch kd-tag">estimated date</span> : null}
                </span>
                <span className="kd-meta">
                  {TYPE_LABEL[e.type]} · {when(e)}
                  {e.importance === "high" ? " · high importance" : ""}
                  {e.tokens.length ? (
                    <>
                      {" · "}
                      {e.tokens.slice(0, 2).map((t, i) => (
                        <span key={t.coinId}>
                          {i ? ", " : ""}
                          <Link href={`/asset/${t.coinId}`} className="link">
                            {t.symbol}
                          </Link>
                        </span>
                      ))}
                    </>
                  ) : null}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="small ink2" style={{ marginTop: 6 }}>
          No high- or medium-importance events in the next {DAYS_AHEAD} days.
        </p>
      )}

      {hiddenMore > 0 || hiddenLow > 0 ? (
        <p className="small muted">
          Not shown:{" "}
          {[hiddenMore > 0 ? `${hiddenMore} more events` : null, hiddenLow > 0 ? `${hiddenLow} low-importance (mostly regular dividends)` : null]
            .filter(Boolean)
            .join(", ")}
          .
        </p>
      ) : null}
      {cal.missing.length ? (
        <p className="small ink2">
          {cal.missing.map((m) => (/[.!?]$/.test(m) ? m : `${m}.`)).join(" ")}
        </p>
      ) : null}

      {fullCalendarLink ? (
        <Link href="/calendar" className="btn btn-secondary btn-block" style={{ marginTop: 6 }}>
          Full economic calendar
        </Link>
      ) : null}
      <details className="how">
        <summary>How importance is decided</summary>
        <p>{cal.importanceRule}</p>
      </details>
      <div className="src" style={{ marginTop: 8 }}>
        <span className="live" aria-hidden />
        <span>As of {utcTime(cal.fetchedAt)} · Sources:</span>
        {used.map((s, i) => (
          <span key={s.name}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              {s.name}
            </a>
            {i < used.length - 1 ? "," : ""}
          </span>
        ))}
      </div>
    </div>
  );
}

export function KeyDatesSkeleton() {
  return (
    <div className="card card-pad" aria-busy="true">
      <h2 className="h3">Key dates</h2>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="skel" style={{ width: `${90 - i * 12}%`, marginTop: 12 }} />
      ))}
    </div>
  );
}
