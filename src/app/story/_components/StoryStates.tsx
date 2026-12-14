import Link from "next/link";

import { longDate } from "./StoryView";

export function StorySkeleton() {
  return (
    <div className="card card-pad" aria-busy="true" aria-label="Loading the daily story" style={{ maxWidth: 560 }}>
      <div className="skel" style={{ width: "40%" }} />
      <div className="skel" style={{ width: "90%", height: 28, marginTop: 14 }} />
      <div className="skel" style={{ width: "70%", height: 28, marginTop: 8 }} />
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="skel" style={{ width: `${85 - i * 8}%`, marginTop: 14 }} />
      ))}
      <p className="muted small" style={{ marginTop: 16 }}>
        Building today&apos;s story from CoinGecko, Alpaca and Yahoo Finance data…
      </p>
    </div>
  );
}

export function StoryUnavailable() {
  return (
    <div className="warnbox">
      <b>Couldn&apos;t load today&apos;s story.</b> Try again in a minute.
    </div>
  );
}

/** A dated link from an earlier day: say so plainly, then show the latest story below. */
export function StoryNotArchived({ date, today }: { date: string; today: string }) {
  return (
    <div className="warnbox" role="status" style={{ maxWidth: 560, marginBottom: 14 }}>
      <b>The story for {longDate(date)} isn&apos;t archived.</b> Stories are built from live prices. Below is the latest story, for {longDate(today)}.{" "}
      <Link href="/story" className="link">
        Latest story
      </Link>
    </div>
  );
}
