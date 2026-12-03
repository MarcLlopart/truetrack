import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { InvestingCalendar } from "@/components/calendar/InvestingCalendar";
import { KeyDates, KeyDatesSkeleton } from "@/components/home/KeyDates";

export const metadata: Metadata = {
  title: "Economic calendar",
  description: "The full economic calendar (Investing.com widget) next to truetrack's own key dates for tokenised stocks on Solana.",
};

export default function CalendarPage() {
  return (
    <div className="stack">
      <div>
        <Link href="/" className="small ink2 back-link">
          ← Today
        </Link>
        <h1 style={{ marginTop: 4 }}>Economic calendar</h1>
        <p className="ink2" style={{ marginTop: 4 }}>
          Economic releases with actual, forecast and previous values. United States first; add other economies with the
          buttons below.
        </p>
      </div>

      <div className="grid-rail wide-rail calendar-grid">
        <section className="card card-pad" aria-labelledby="full-cal">
          <h2 id="full-cal" className="h3" style={{ marginBottom: 10 }}>
            Full economic calendar
          </h2>
          <InvestingCalendar />
          <p className="small muted" style={{ marginTop: 10 }}>
            This calendar is an embedded Investing.com widget. truetrack can&apos;t read its data, so Key dates, the daily
            summary and &ldquo;Why it moved&rdquo; keep using our own sources (Yahoo Finance, Alpaca, the Federal Reserve
            and BEA).
          </p>
        </section>

        <aside className="stack">
          <Suspense fallback={<KeyDatesSkeleton />}>
            <KeyDates fullCalendarLink={false} />
          </Suspense>
        </aside>
      </div>
    </div>
  );
}
