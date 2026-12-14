import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { DaySummary } from "@/components/home/DaySummary";
import { KeyDates, KeyDatesSkeleton } from "@/components/home/KeyDates";
import { shortIssuer, utcTime } from "@/components/ui/fmt";
import { type MoverItem, MoversTabs } from "@/components/ui/Movers";
import { TokenLogo } from "@/components/ui/TokenLogo";
import { GapBadge, SourceLine } from "@/components/ui/truth";
import { WalletButton } from "@/components/wallet/WalletButton";

import { getStory, type Story } from "./story/_data/story";
import { indexMoves, leadComparison, marketSession, sentiment } from "./_data/home";
import { furthestFromReal, getSnapshot, type Group, movers, shortName, type Snapshot } from "./_data/snapshot";

/*
 * Layout (Revolut / Trade Republic style):
 *   1. Daily summary band: the day in one line, sentiment (rule on hover), key numbers.
 *   2. Movers, each with an expandable "Why" row (left column).
 *   3. Right rail: Key dates (calendar), true-or-not check, wallet and simulator calls to action.
 * Both columns stretch so their last cards end level on desktop.
 */

export default function TodayPage() {
  return (
    <div className="stack">
      <div>
        <h1>What moved today</h1>
        <p className="ink2" style={{ marginTop: 4 }}>
          Compare token prices on Solana with the share prices of the stocks and ETFs they track.
        </p>
      </div>
      <Suspense fallback={<TodaySkeleton />}>
        <Today />
      </Suspense>
    </div>
  );
}

function toMover(g: Group, closed: Map<string, Story["closedMoves"][number]>): MoverItem {
  const c = closed.get(g.key);
  return {
    key: g.key,
    name: shortName(g.name),
    ticker: g.ticker,
    leadId: g.lead.id,
    leadSymbol: g.lead.symbol,
    rwaId: g.lead.rwaId,
    image: g.lead.image,
    price: g.lead.price,
    change: g.lead.change24h,
    volume: g.volume,
    gapPct: g.lead.gapPct,
    basisDiffers: g.lead.basisDiffers,
    realChange: g.lead.real?.changePct ?? null,
    realSession: g.lead.real?.session ?? null,
    issuers: [...new Set(g.tokens.map((t) => shortIssuer(t.issuer)))],
    tokens: g.tokens.map((t) => ({ symbol: t.symbol, issuer: t.issuer, change: t.change24h })),
    closed: c ? { movePct: c.movePct, closeAt: c.closeAt, nowSession: c.nowSession } : null,
  };
}

/** The story adds the headline and closed-market moves; if it is slow or fails, the page still renders from the snapshot. */
async function storyOrNull(): Promise<Story | null> {
  const timeout = new Promise<null>((r) => setTimeout(() => r(null), 6000));
  try {
    return await Promise.race([getStory(), timeout]);
  } catch (error) {
    console.error("Today: story unavailable", error);
    return null;
  }
}

async function Today() {
  await connection();
  let snap: Snapshot;
  try {
    snap = await getSnapshot();
  } catch (error) {
    console.error("Today: snapshot failed", error);
    return (
      <div className="warnbox">
        <b>Couldn&apos;t reach CoinGecko.</b> Try again in a minute.
      </div>
    );
  }
  const story = await storyOrNull();

  const m = movers(snap);
  const closed = new Map((story?.closedMoves ?? []).map((c) => [c.rwaId, c]));
  const lists = {
    gainers: m.gainers.map((g) => toMover(g, closed)),
    losers: m.losers.map((g) => toMover(g, closed)),
    traded: m.traded.map((g) => toMover(g, closed)),
  };
  const far = furthestFromReal(snap, 5);
  const t = snap.tracking;

  return (
    <>
      <DaySummary
        date={new Date(snap.fetchedAt).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}
        lead={leadComparison(snap)}
        headline={story?.headline ?? null}
        headlineAt={story?.fetchedAt ?? null}
        sentiment={sentiment(snap)}
        session={marketSession(snap)}
        indexes={indexMoves(snap)}
        up={snap.up}
        down={snap.down}
        total={snap.counts.total}
        volume={snap.volume}
        tracking={{ good: t.good, n: t.n }}
        fetchedAt={snap.fetchedAt}
        realSources={snap.realSources}
      />

      <div className="grid-rail home-grid">
        <div className="stack">
          <MoversTabs lists={lists} />
        </div>

        <aside className="stack" aria-label="More for today">
          <Suspense fallback={<KeyDatesSkeleton />}>
            <KeyDates />
          </Suspense>

          <div className="card card-pad">
            <h2 className="h3">How closely do prices match?</h2>
            {t.n ? (
              <>
                <p className="ink2 small" style={{ margin: "4px 0 10px" }}>
                  <b>
                    {t.good} of {t.n}
                  </b>{" "}
                  actively traded tokens are within 0.5% of the share price.
                </p>
                <div
                  className="meter"
                  role="img"
                  aria-label={`${t.good} tracking, ${t.watch} watch, ${t.off} off, ${t.basis} on a different price basis`}
                >
                  <span style={{ flex: t.good, background: "var(--up)" }} />
                  <span style={{ flex: t.watch, background: "var(--warn)" }} />
                  <span style={{ flex: t.off, background: "var(--down)" }} />
                  <span style={{ flex: t.basis, background: "var(--muted)" }} />
                </div>
                <div className="legend">
                  <span>✓ {t.good} tracking</span>
                  <span>! {t.watch} watch (0.5–2%)</span>
                  <span>! {t.off} off (≥2%)</span>
                  {t.basis ? <span>⚠ {t.basis} basis differs</span> : null}
                </div>
              </>
            ) : (
              <p className="ink2 small">Share prices are unavailable right now.</p>
            )}
            {far.length ? (
              <>
                <h3 className="small muted" style={{ fontWeight: 600, margin: "14px 0 4px" }}>
                  Largest price gaps
                </h3>
                {far.map((r) => (
                  <Link key={r.id} href={`/asset/${r.id}`} className="far-row">
                    <span className="far-name">
                      <TokenLogo src={r.image} label={r.ticker ?? r.symbol} size={24} />
                      <b>{shortName(r.display)}</b> <span className="muted small">{r.symbol}</span>
                    </span>
                    <span className="far-gap">
                      <GapBadge gapPct={r.gapPct} basisDiffers={r.basisDiffers} />
                      {r.real ? <span className="muted">share {utcTime(r.real.asOf)}</span> : null}
                    </span>
                  </Link>
                ))}
              </>
            ) : null}
            <div style={{ marginTop: 10 }}>
              <SourceLine at={snap.fetchedAt} real={snap.realSources ?? true} />
            </div>
          </div>

          <div className="card card-pad">
            <h2 className="h3">Your holdings</h2>
            <p className="ink2 small" style={{ margin: "6px 0 12px" }}>
              Connect your Solana wallet to compare your tokens with the shares they track.
            </p>
            <WalletButton variant="cta" />
          </div>
          <div className="card card-pad">
            <h2 className="h3">Test a portfolio</h2>
            <p className="ink2 small" style={{ margin: "6px 0 12px" }}>
              Use past prices to see how different mixes of stocks and ETFs might perform.
            </p>
            <Link href="/simulate" className="btn btn-secondary btn-block">
              Open simulator
            </Link>
          </div>
        </aside>
      </div>
    </>
  );
}

function TodaySkeleton() {
  return (
    <div className="stack" aria-busy="true" aria-label="Loading market data">
      <div className="card card-pad">
        <div className="skel" style={{ width: "30%" }} />
        <div className="skel" style={{ width: "70%", height: 26, marginTop: 12 }} />
        <div className="grid-2" style={{ marginTop: 16 }}>
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="skel" style={{ height: 52 }} />
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 14 }}>
          Loading token prices from CoinGecko and matching share prices…
        </p>
      </div>
      <div className="grid-rail">
        <div className="card">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="list-row">
              <div className="avatar" />
              <div className="mid">
                <div className="skel" style={{ width: "45%" }} />
                <div className="skel" style={{ width: "30%", height: 9, marginTop: 6 }} />
              </div>
              <div className="skel" style={{ width: 70 }} />
            </div>
          ))}
        </div>
        <div className="card card-pad">
          <div className="skel" style={{ width: "60%" }} />
          <div className="skel" style={{ width: "90%", marginTop: 10 }} />
        </div>
      </div>
    </div>
  );
}
