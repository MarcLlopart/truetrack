import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { int, shortIssuer, usdCompact, utcTime } from "@/components/ui/fmt";
import { type MoverItem, MoversTabs } from "@/components/ui/Movers";
import { TokenLogo } from "@/components/ui/TokenLogo";
import { GapBadge, SourceLine } from "@/components/ui/truth";

import { furthestFromReal, getSnapshot, type Group, movers, shortName, type Snapshot } from "./_data/snapshot";

export default function TodayPage() {
  return (
    <div className="stack">
      <div>
        <h1>What moved today</h1>
        <p className="ink2" style={{ marginTop: 4 }}>
          Tokenised stocks and ETFs on Solana, checked against the real stocks they stand for.
        </p>
      </div>
      <Suspense fallback={<TodaySkeleton />}>
        <Today />
      </Suspense>
    </div>
  );
}

function toMover(g: Group): MoverItem {
  return {
    key: g.key,
    name: shortName(g.name),
    ticker: g.ticker,
    leadId: g.lead.id,
    leadSymbol: g.lead.symbol,
    image: g.lead.image,
    price: g.lead.price,
    change: g.lead.change24h,
    volume: g.volume,
    gapPct: g.lead.gapPct,
    basisDiffers: g.lead.basisDiffers,
    realChange: g.lead.real?.changePct ?? null,
    realSession: g.lead.real?.session ?? null,
    issuers: [...new Set(g.tokens.map((t) => shortIssuer(t.issuer)))],
  };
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
        <b>Couldn&apos;t reach CoinGecko.</b> Market data is unavailable right now; try again in a minute. We never show
        old or made-up prices in its place.
      </div>
    );
  }

  const m = movers(snap);
  const lists = { gainers: m.gainers.map(toMover), losers: m.losers.map(toMover), traded: m.traded.map(toMover) };
  const far = furthestFromReal(snap, 5);
  const loser = m.losers[0];
  const gainer = m.gainers[0];
  const headline =
    loser && gainer
      ? `${shortName(loser.name)} slid ${Math.abs(loser.lead.change24h!).toFixed(1)}% on Solana. ${shortName(gainer.name)} rose ${gainer.lead.change24h!.toFixed(1)}%.`
      : null;

  return (
    <div className="grid-rail">
      <div className="stack">
        <Pulse snap={snap} />
        <MoversTabs lists={lists} />
      </div>

      <aside className="stack">
        {headline ? (
          <div className="card card-pad">
            <div className="eyebrow accent">Today&apos;s story</div>
            <h3 style={{ fontSize: 19, margin: "6px 0" }}>{headline}</h3>
            {snap.tracking.n ? (
              <p className="ink2 small">
                {snap.tracking.good} of {snap.tracking.n} liquid tokens sat within 0.5% of their real stock price.
              </p>
            ) : null}
            <div style={{ marginTop: 10 }}>
              <SourceLine at={snap.fetchedAt} real={snap.realSources ?? true} />
            </div>
          </div>
        ) : null}

        {far.length ? (
          <div className="card card-pad">
            <h3>Furthest from the real price</h3>
            <p className="muted small" style={{ marginBottom: 6 }}>
              Liquid tokens, gap to the real stock
            </p>
            {far.map((r) => (
              <Link
                key={r.id}
                href={`/asset/${r.id}`}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, padding: "6px 0" }}
              >
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 8 }}>
                  <TokenLogo src={r.image} label={r.ticker ?? r.symbol} size={24} />
                  <b>{shortName(r.display)}</b> <span className="muted small">{r.symbol}</span>
                </span>
                <GapBadge gapPct={r.gapPct} basisDiffers={r.basisDiffers} />
              </Link>
            ))}
          </div>
        ) : null}

        <div className="card card-pad">
          <h3>Check your tokens</h3>
          <p className="ink2 small" style={{ margin: "6px 0 12px" }}>
            Connect a Solana wallet to see whether the stocks you hold track their real prices. Read-only.
          </p>
          <Link href="/wallet" className="btn btn-primary btn-block">
            Connect wallet
          </Link>
        </div>
        <div className="card card-pad">
          <h3>Try a portfolio</h3>
          <p className="ink2 small" style={{ margin: "6px 0 12px" }}>
            Simulate a mix of tokenised stocks and ETFs from their real price history, then build it with swaps you sign.
          </p>
          <Link href="/simulate" className="btn btn-secondary btn-block">
            Open simulator
          </Link>
        </div>
      </aside>
    </div>
  );
}

function Pulse({ snap }: { snap: Snapshot }) {
  const t = snap.tracking;
  const flat = snap.counts.total - snap.up - snap.down;
  return (
    <div className="card card-pad">
      <div className="grid-2" style={{ gap: 18 }}>
        <div>
          <div className="ink2 small">Do Solana stock tokens track the real stocks?</div>
          {t.n ? (
            <>
              <div className="hero-num" style={{ margin: "4px 0 2px" }}>
                {t.good} of {t.n}
              </div>
              <div className="ink2 small" style={{ marginBottom: 10 }}>
                liquid tokens within 0.5% of the real price
              </div>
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
                <span>✓ {t.good} tracking (&lt;0.5%)</span>
                <span>! {t.watch} watch (0.5–2%)</span>
                <span>! {t.off} off (&gt;2%)</span>
                {t.basis ? <span>⚠ {t.basis} price basis differs</span> : null}
              </div>
            </>
          ) : (
            <p className="ink2" style={{ marginTop: 6 }}>
              Real stock prices are unavailable right now, so the tracking check is paused.
            </p>
          )}
        </div>
        <div>
          <div className="ink2 small">Traded in 24h</div>
          <div className="hero-num" style={{ margin: "4px 0 2px" }}>
            {usdCompact(snap.volume)}
          </div>
          <div className="ink2 small" style={{ marginBottom: 10 }}>
            across {int(snap.counts.total)} tokens · {snap.counts.stock} stocks, {snap.counts.etf} ETFs
          </div>
          <div className="meter" role="img" aria-label={`${snap.up} up, ${snap.down} down, ${flat} flat or no data`}>
            <span style={{ flex: snap.up, background: "var(--up)" }} />
            <span style={{ flex: snap.down, background: "var(--down)" }} />
            <span style={{ flex: flat, background: "var(--surface2)" }} />
          </div>
          <div className="legend">
            <span>▲ {snap.up} up</span>
            <span>▼ {snap.down} down</span>
            <span className="muted">{flat} flat or no data</span>
          </div>
        </div>
      </div>
      <div style={{ marginTop: 14 }}>
        <SourceLine at={snap.fetchedAt} real={snap.realSources ?? true} extra={snap.realAvailable ? `real prices checked at ${utcTime(snap.fetchedAt)}` : "real prices unavailable"} />
      </div>
    </div>
  );
}

function TodaySkeleton() {
  return (
    <div className="grid-rail" aria-busy="true" aria-label="Loading market data">
      <div className="stack">
        <div className="card card-pad">
          <div className="skel" style={{ width: "40%" }} />
          <div className="skel" style={{ width: "25%", height: 30, marginTop: 12 }} />
          <div className="skel" style={{ width: "100%", height: 10, marginTop: 16 }} />
          <p className="muted small" style={{ marginTop: 14 }}>
            Loading prices from CoinGecko and real stock prices…
          </p>
        </div>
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
      </div>
      <aside className="stack">
        <div className="card card-pad">
          <div className="skel" style={{ width: "60%" }} />
          <div className="skel" style={{ width: "90%", marginTop: 10 }} />
        </div>
      </aside>
    </div>
  );
}
