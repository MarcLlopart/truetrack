import Link from "next/link";

import type { IndexMove, MarketSession, Sentiment } from "@/app/_data/home";

import { int, usdCompact, utcTime } from "../ui/fmt";
import { Change, SourceLine } from "../ui/truth";

/**
 * The top-of-page daily summary: one plain line on the day, a sentiment label
 * computed from stated rules, and the day's key numbers. Every figure comes
 * from the market snapshot; the rules are visible on hover and on tap.
 */
export function DaySummary({
  date,
  headline,
  sentiment,
  session,
  indexes,
  up,
  down,
  total,
  volume,
  tracking,
  fetchedAt,
  realSources,
}: {
  date: string;
  headline: string | null;
  sentiment: Sentiment | null;
  session: MarketSession | null;
  indexes: IndexMove[];
  up: number;
  down: number;
  total: number;
  volume: number;
  tracking: { good: number; n: number };
  fetchedAt: string;
  realSources: string | null;
}) {
  const ruleTitle = sentiment
    ? `${sentiment.signals.map((s) => `${s.label}: ${s.value} (${s.sign > 0 ? "+1" : s.sign < 0 ? "−1" : "0"}; ${s.rule})`).join("\n")}\n\n${sentiment.rule}`
    : undefined;

  return (
    <section className="card card-pad summary" aria-labelledby="summary-title">
      <div className="summary-top">
        <span className="eyebrow accent">{date} · Daily summary</span>
        {session ? (
          <span className={`badge session ${session.tone}`} title={session.asOf ? `Latest SPY trade: ${utcTime(session.asOf)}` : undefined}>
            <span aria-hidden>●</span> {session.label}
          </span>
        ) : null}
      </div>

      <h2 id="summary-title" className="summary-line">
        {headline ?? "Tokenised stocks and ETFs on Solana, today."}
      </h2>

      <div className="summary-meta">
        {sentiment ? (
          <>
            <span className={`badge sentiment ${sentiment.tone}`} title={ruleTitle}>
              {sentiment.tone === "up" ? "▲" : sentiment.tone === "down" ? "▼" : "◆"} Sentiment: {sentiment.label}
            </span>
            <details className="how">
              <summary>How is sentiment calculated?</summary>
              <ul>
                {sentiment.signals.map((s) => (
                  <li key={s.label}>
                    <b>{s.label}:</b> {s.value}{" "}
                    <span className="muted">
                      ({s.sign > 0 ? "+1" : s.sign < 0 ? "−1" : "0"}; {s.rule})
                    </span>
                  </li>
                ))}
              </ul>
              <p>{sentiment.rule}</p>
            </details>
          </>
        ) : null}
        <span className="spacer" />
        <Link href="/story" className="link small">
          Read today&apos;s story →
        </Link>
      </div>

      <div className="kpis">
        <div className="kpi">
          <div className="l">Tokens up or down, 24h</div>
          <div className="v">
            <span className="chg up">▲ {int(up)}</span> <span className="chg down">▼ {int(down)}</span>
          </div>
          <div className="h">of {int(total)} tokens</div>
        </div>
        <div className="kpi">
          <div className="l">Traded, 24h</div>
          <div className="v">{usdCompact(volume)}</div>
          <div className="h">all tokens, CoinGecko</div>
        </div>
        <div className="kpi">
          <div className="l">Near the share price</div>
          <div className="v">{tracking.n ? `${tracking.good} of ${tracking.n}` : "—"}</div>
          <div className="h">{tracking.n ? "liquid tokens within 0.5%" : "share prices unavailable"}</div>
        </div>
        {indexes.map((ix) => (
          <div className="kpi" key={ix.ticker}>
            <div className="l">{ix.label}</div>
            <div className="v">
              <Change pct={ix.changePct} />
            </div>
            <div className="h">{ix.ticker} since last close</div>
          </div>
        ))}
      </div>

      <SourceLine at={fetchedAt} real={realSources ?? true} />
    </section>
  );
}
