import Link from "next/link";

import type { IndexMove, LeadComparison, MarketSession, Sentiment } from "@/app/_data/home";

import { int, shortIssuer, signedPct, usd, usdCompact, utcDateTime, utcTime } from "../ui/fmt";
import { Change, GapBadge, SESSION_LABEL, SourceLine } from "../ui/truth";

/** "still close to" / "1.20% below": where the token sits against the share. */
function gapWords(gap: number): string {
  if (Math.abs(gap) < 0.5) return `still close to the share price (${signedPct(gap)})`;
  return `${Math.abs(gap).toFixed(2)}% ${gap >= 0 ? "above" : "below"} the share price`;
}

function leadHeadline(l: LeadComparison): string {
  if (l.kind === "quiet") return `${l.tracking.good} of ${l.tracking.n} actively traded tokens stayed within 0.5% of their share price.`;
  if (l.kind === "opposite") return `${l.name} moved in opposite directions. Its token is ${gapWords(l.gapPct)}.`;
  if (l.kind === "gap") return `${l.name}'s token is ${gapWords(l.gapPct)}.`;
  const move = (v: number) => `${v >= 0 ? "rose" : "fell"} ${Math.abs(v).toFixed(2)}%`;
  return `${l.name}'s token ${move(l.token.change24h)} in 24h while the share ${move(l.share.changePct)} since its close.`;
}

/** "Fri 11 Dec" */
function shortDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

/** When the share quote was taken, saying "last trade" with the date when the market has been shut for a while. */
function shareWhen(l: LeadComparison): string {
  const session = SESSION_LABEL[l.share.session] ?? l.share.session;
  if (l.share.stale) return `${l.share.session === "regular" ? "last close" : "last trade"} ${utcDateTime(l.share.asOf)}${l.share.session === "regular" ? "" : `, ${session}`}`;
  return `${utcTime(l.share.asOf)}, ${session}`;
}

/**
 * The top-of-page daily summary. It leads with one token next to its share
 * (both returns, the gap and both quote times); when no comparable quote exists
 * it falls back to the story headline. Every figure comes from the market
 * snapshot, and each headline carries the snapshot time it was built from.
 */
export function DaySummary({
  date,
  lead,
  headline,
  headlineAt,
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
  lead: LeadComparison | null;
  headline: string | null;
  /** Snapshot time behind `headline` (the story can be built from an earlier snapshot). */
  headlineAt: string | null;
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
  const ix = indexes.filter((i) => i.changePct != null);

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

      {lead ? (
        <div className="lead">
          <div className="lead-text">
            <h2 id="summary-title" className="summary-line">
              {leadHeadline(lead)}
            </h2>
            <p className="small muted" style={{ marginTop: 6 }}>
              {lead.kind === "quiet" ? `Most traded example: ${lead.name} · ` : ""}
              {lead.token.symbol} · {shortIssuer(lead.token.issuer)} · {lead.ticker}{" "}
              {lead.share.stale ? `last ${lead.share.session === "regular" ? "close" : "trade"} ${shortDay(lead.share.asOf)}` : SESSION_LABEL[lead.share.session] ?? ""} · snapshot{" "}
              {utcTime(fetchedAt)}
            </p>
          </div>
          <div className="lead-stats">
            <div className="kpi">
              <div className="l">Token · {lead.token.symbol}</div>
              <div className="v">
                <Change pct={lead.token.change24h} />
              </div>
              <div className="h">Past 24 hours · {usd(lead.token.price)}</div>
            </div>
            <div className="kpi">
              <div className="l">Share · {lead.ticker}</div>
              <div className="v">
                <Change pct={lead.share.changePct} />
              </div>
              <div className="h">
                {lead.share.stale && lead.share.session === "regular"
                  ? `Last close, ${shortDay(lead.share.asOf)}`
                  : lead.share.stale
                    ? `Last trade, ${shortDay(lead.share.asOf)}`
                    : `Since the ${lead.share.session === "regular" ? "previous" : "latest"} close`}{" "}
                · {usd(lead.share.price)}
              </div>
            </div>
            <div className="kpi">
              <div className="l">Price gap</div>
              <div className="v">{signedPct(lead.gapPct)}</div>
              <div className="h">Token {lead.gapPct >= 0 ? "above" : "below"} the share price</div>
            </div>
          </div>
          <p className="small ink2 lead-note">
            {lead.share.stale ? "The US market is shut, so the share price is its last available quote. " : ""}The two returns start at different times. The gap
            compares the latest prices: token at {utcTime(lead.token.at)} (CoinGecko), share at{" "}
            {shareWhen(lead)} ({lead.share.source}). <GapBadge gapPct={lead.gapPct} />{" "}
            <Link href={`/asset/${lead.token.id}#chart`} className="link">
              View {lead.name} chart →
            </Link>{" · "}
            <Link href={`/asset/${lead.token.id}#issuers`} className="link">
              {lead.otherIssuers ? `Compare ${lead.name} issuers →` : `Open ${lead.name} →`}
            </Link>
          </p>
        </div>
      ) : (
        <div>
          <h2 id="summary-title" className="summary-line">
            {headline ?? "Tokenised stocks and ETFs on Solana, today."}
          </h2>
          {headline && headlineAt ? <p className="small muted" style={{ marginTop: 6 }}>From the daily story · snapshot {utcTime(headlineAt)}</p> : null}
        </div>
      )}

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
      </div>
      {ix.length ? (
        <p className="small ink2 index-line">
          {ix.map((i, n) => (
            <span key={i.ticker}>
              {n ? " · " : ""}
              {i.label} <Change pct={i.changePct} /> <span className="muted">({i.ticker} since last close)</span>
            </span>
          ))}
        </p>
      ) : null}

      <SourceLine at={fetchedAt} real={realSources ?? true} />
    </section>
  );
}
