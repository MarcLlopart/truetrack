import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { AssetHistory } from "@/components/ui/AssetHistory";
import { DriftCharts, type DriftPointLite, type SessionLite } from "@/components/ui/DriftCharts";
import { TokenLogo } from "@/components/ui/TokenLogo";
import { shortIssuer, usd, usdCompact, utcTime } from "@/components/ui/fmt";
import { Change, GapBadge, SESSION_LABEL, SourceLine } from "@/components/ui/truth";
import { QuickBuy } from "@/components/wallet/QuickBuy";
import { WhereToBuy } from "@/components/WhereToBuy";
import { getClosedMarketDrift } from "@/lib/drift";
import { getLiquidity } from "@/lib/liquidity";

import { getSnapshot, type Row } from "../../_data/snapshot";

export const metadata: Metadata = {
  title: "Asset",
  description: "Compare token and share prices, check liquidity and see where to buy on Solana.",
};

export default function AssetPage({ params }: PageProps<"/asset/[id]">) {
  return (
    <div className="stack">
      <Link href="/markets" className="small ink2 back-link" style={{ alignSelf: "flex-start" }}>
        ← Markets
      </Link>
      <Suspense fallback={<AssetSkeleton />}>
        <Asset params={params} />
      </Suspense>
    </div>
  );
}

async function Asset({ params }: Pick<PageProps<"/asset/[id]">, "params">) {
  await connection();
  const { id } = await params;
  let snap;
  try {
    snap = await getSnapshot();
  } catch (error) {
    console.error("Asset: snapshot failed", error);
    return (
      <div className="warnbox">
        <b>Couldn&apos;t reach CoinGecko.</b> Try again in a minute.
      </div>
    );
  }
  const row = snap.rows.find((r) => r.id === id);
  if (!row) {
    return (
      <div className="card card-pad">
        <h1 style={{ fontSize: 22 }}>Token not found</h1>
        <p className="ink2" style={{ margin: "6px 0 14px" }}>
          There is no tokenised stock or ETF on Solana with the id “{id}” in CoinGecko&apos;s data.
        </p>
        <Link href="/markets" className="btn btn-primary">
          Browse markets
        </Link>
      </div>
    );
  }

  const siblings = row.rwaId ? snap.rows.filter((r) => r.rwaId === row.rwaId && r.price != null) : [row];
  siblings.sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));

  const simulateHref = `/simulate?add=${encodeURIComponent(row.id)}`;

  return (
    <>
      <div className="grid-rail wide-rail">
        <div className="stack">
          <div className="card card-pad">
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
              <TokenLogo src={row.image} label={row.ticker ?? row.symbol} size={44} />
              <div style={{ minWidth: 0 }}>
                <h1 style={{ fontSize: 22 }}>{row.name}</h1>
                <div className="small muted">
                  {row.symbol} · {shortIssuer(row.issuer)} · {row.kind === "etf" ? "ETF" : "Stock"} · mint{" "}
                  <span className="mono">
                    {row.mint.slice(0, 6)}…{row.mint.slice(-4)}
                  </span>
                </div>
              </div>
              <span className="spacer" />
              <a className="link small" href="#chart">View chart ↓</a>
              <div className="hide-mobile action-pair">
                <Link href={simulateHref} className="btn btn-secondary">
                  Simulate
                </Link>
                <a href="#buy" className="btn btn-primary">
                  Buy on Solana
                </a>
              </div>
            </div>

            <PriceCheck row={row} at={snap.fetchedAt} />

            <dl className="kv asset-facts">
              <dt>Token 24h</dt>
              <dd>
                <Change pct={row.change24h} />
              </dd>
              <dt>Volume 24h</dt>
              <dd>{usdCompact(row.volume24h)}</dd>
              <dt>Market cap</dt>
              <dd>{usdCompact(row.marketCap)}</dd>
            </dl>
            <p className="small muted" style={{ marginTop: 6 }}>
              These figures are for {row.symbol} ({shortIssuer(row.issuer)}) only.
            </p>
          </div>

          <div id="chart" className="card card-pad">
            <AssetHistory key={row.id} id={row.id} symbol={row.symbol} issuer={shortIssuer(row.issuer)}>
              {row.rwaId ? (
                <Suspense fallback={<ChartSkeleton />}>
                  <Drift rwaId={row.rwaId} symbol={row.symbol} />
                </Suspense>
              ) : null}
            </AssetHistory>
          </div>

          {row.rwaId ? (
            <Suspense fallback={<div className="card card-pad"><div className="skel" style={{ width: "40%" }} /></div>}>
              <Liquidity rwaId={row.rwaId} tokenId={row.id} symbol={row.symbol} issuer={shortIssuer(row.issuer)} />
            </Suspense>
          ) : null}
        </div>

        <aside className="stack">
          {siblings.length > 1 ? (
            <div id="issuers" className="card" style={{ overflow: "hidden", scrollMarginTop: 80 }}>
              <div className="card-pad" style={{ paddingBottom: 4 }}>
                <h2 className="h3">Same stock, other issuers</h2>
                <p className="small muted">
                  Compare price gaps and trading volume across issuers.
                  {row.real ? ` Each gap uses the ${row.ticker} share price at ${utcTime(row.real.asOf)} and token prices at ${utcTime(snap.fetchedAt)}.` : ""}
                </p>
              </div>
              {siblings.slice(0, 6).map((s) => (
                <Link
                  key={s.id}
                  href={`/asset/${s.id}`}
                  className="list-row"
                  aria-current={s.id === row.id ? "page" : undefined}
                  style={s.id === row.id ? { background: "var(--surface2)" } : undefined}
                >
                  <TokenLogo src={s.image} label={s.ticker ?? s.symbol} size={28} />
                  <div className="mid">
                    <div className="t1">
                      {s.symbol} <span className="muted small">{shortIssuer(s.issuer)}</span>
                    </div>
                    <div className="t2">
                      {usd(s.price)} · {usdCompact(s.volume24h)} vol
                    </div>
                  </div>
                  <GapBadge volume24h={s.volume24h} gapPct={s.gapPct} basisDiffers={s.basisDiffers} />
                </Link>
              ))}
            </div>
          ) : null}
          <div id="buy" className="card card-pad" style={{ scrollMarginTop: 80 }}>
            <div className="plain-ui">
              {row.price != null ? (
                <div style={{ marginBottom: 16 }}>
                  <QuickBuy
                    asset={{ mint: row.mint, name: row.name, symbol: row.symbol, image: row.image, ticker: row.ticker }}
                  />
                </div>
              ) : null}
              <WhereToBuy asset={{ id: row.id, mint: row.mint, symbol: row.symbol, issuer: row.issuer }} />
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>
              Swap from your wallet on Solana. Exchanges require an account.
            </p>
          </div>
        </aside>
      </div>

      <div className="sticky-cta">
        <Link href={simulateHref} className="btn btn-secondary" style={{ flex: 1 }}>
          Simulate
        </Link>
        <a href="#buy" className="btn btn-primary" style={{ flex: 1.6 }}>
          Buy on Solana
        </a>
      </div>
    </>
  );
}

/**
 * The answer to "how far is this token from its share?", directly under the title:
 * both prices with their times and sources, the gap, and the market session.
 */
function PriceCheck({ row, at }: { row: Row; at: string }) {
  const real = row.real;
  return (
    <section aria-labelledby="price-check" className="price-check">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <h2 id="price-check" className="h3">
          Token vs share price
        </h2>
        {real || row.basisDiffers ? <GapBadge volume24h={row.volume24h} gapPct={row.gapPct} basisDiffers={row.basisDiffers} /> : null}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
        <div className="stat">
          <div className="l">
            Token · {row.symbol} · {shortIssuer(row.issuer)}
          </div>
          <div className="v">{usd(row.price)}</div>
          <div className="h">CoinGecko snapshot · {utcTime(at)}</div>
        </div>
        <div className="stat">
          <div className="l">Share · {row.ticker ?? "—"}</div>
          <div className="v">{usd(real?.price)}</div>
          <div className="h">{real ? `${real.source ? `${real.source} · ` : ""}${SESSION_LABEL[real.session]} · ${utcTime(real.asOf)}` : "No share price"}</div>
        </div>
      </div>
      <p className="small ink2" style={{ marginTop: 10 }}>
        {row.privateCompany
          ? "This is a private company, so there is no public market price to check the token against."
          : !row.ticker
            ? "We couldn’t find a public listing for this asset."
            : !real
              ? "The share price is unavailable right now."
              : row.basisDiffers
                ? `This token is priced on a different basis from one ${row.ticker} share${row.basisRatio ? ` (it trades at about ${row.basisRatio.toFixed(1)}× the share price)` : ""}, for example after a split. A gap would be misleading, so none is shown.`
                : row.gapPct == null
                  ? "There’s no comparable token price for this share."
                  : row.volume24h === 0
                    ? "CoinGecko reports no trading volume in the past 24 hours. The token price may be out of date."
                    : `${row.symbol} trades ${Math.abs(row.gapPct).toFixed(2)}% ${row.gapPct >= 0 ? "above" : "below"} the ${row.ticker} share price (${SESSION_LABEL[real.session]}). The gap compares the latest prices, so it can be small even when the 24h and since-close returns differ.`}
      </p>
      {real ? (
        <div style={{ marginTop: 8 }}>
          <SourceLine at={at} real={[real.source, real.closeSource].filter(Boolean).join(", ")} />
        </div>
      ) : null}
    </section>
  );
}

async function Drift({ rwaId, symbol }: { rwaId: string; symbol: string }) {
  let drift;
  try {
    drift = await getClosedMarketDrift(rwaId, 7);
  } catch (error) {
    console.error("Asset: drift failed", error);
  }
  if (!drift) return <p className="muted small">Price history is unavailable right now.</p>;
  const points: DriftPointLite[] = drift.points.map((p) => ({
    t: Date.parse(p.t),
    token: p.tokenPrice,
    real: p.realPrice,
    gap: p.gapPct,
    session: p.session,
  }));
  const sessions: SessionLite[] = drift.sessions.map((s) => ({ session: s.session, start: Date.parse(s.start), end: Date.parse(s.end) }));
  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <h2 className="h3">Last 7 days, hourly</h2>
        {drift.note ? <span className="small muted">{drift.note}</span> : null}
      </div>
      <DriftCharts points={points} sessions={sessions} symbol={symbol} ticker={drift.ticker} realSource={drift.sources.real} />
      <div style={{ marginTop: 10 }}>
        <SourceLine
          at={drift.fetchedAt}
          real={drift.sources.real ?? false}
          extra={`token price aggregated over ${drift.rwa.symbol.toUpperCase()} tokens`}
        />
      </div>
    </>
  );
}

async function Liquidity({ rwaId, tokenId, symbol, issuer }: { rwaId: string; tokenId: string; symbol: string; issuer: string }) {
  let liq;
  try {
    liq = await getLiquidity(rwaId);
  } catch (error) {
    console.error("Asset: liquidity failed", error);
  }
  if (!liq) return null;
  const markets = liq.topMarkets.filter((m) => m.costToMoveUp2PctUsd != null).slice(0, 8);
  const max = Math.max(1, ...markets.map((m) => m.costToMoveUp2PctUsd ?? 0));
  const solShare = liq.all.costToMoveUp2PctUsd > 0 ? (liq.solana.costToMoveUp2PctUsd / liq.all.costToMoveUp2PctUsd) * 100 : null;
  const own = liq.solanaTokens.find((t) => t.coinId === tokenId);
  return (
    <div className="card card-pad">
      <h2 className="h3">Market depth</h2>
      {own ? (
        <div className="stat" style={{ margin: "10px 0 14px" }}>
          <div className="l">
            This token only · {symbol} · {issuer}
          </div>
          <div className="v">{usdCompact(own.reserveUsd)}</div>
          <div className="h">
            {own.pools
              ? `Pool reserves in ${own.pools} Solana ${own.pools === 1 ? "pool" : "pools"} (CoinGecko onchain), not +2% depth · ${usdCompact(own.volume24hUsd)} pool volume in 24h`
              : "No Solana DEX pools found for this token"}
          </div>
        </div>
      ) : null}
      <div className="eyebrow" style={{ marginTop: 4 }}>
        All issuers and networks
      </div>
      <p className="small ink2" style={{ margin: "4px 0 12px" }}>
        Depth estimates how much it would cost to raise the price by 2%. These totals add up every market for every token of {liq.rwa.symbol.toUpperCase()},
        including other issuers and other networks, so they are not the amount available in {symbol} alone.
      </p>
      <div className="grid-2" style={{ gap: 10, marginBottom: 14 }}>
        <div className="stat">
          <div className="l">Total depth, all issuers and networks (+2%)</div>
          <div className="v">{usdCompact(liq.all.costToMoveUp2PctUsd)}</div>
          <div className="h">
            {liq.all.marketsWithDepth} of {liq.all.markets} markets report depth
          </div>
        </div>
        <div className="stat">
          <div className="l">Solana markets, all issuers (+2%)</div>
          <div className="v">{usdCompact(liq.solana.costToMoveUp2PctUsd)}</div>
          <div className="h">
            {solShare == null
              ? "No depth data"
              : `${solShare >= 10 ? solShare.toFixed(0) : solShare >= 1 ? solShare.toFixed(1) : solShare.toFixed(2)}% of all depth`}
          </div>
        </div>
      </div>
      {markets.length ? (
        <div role="list" aria-label="Depth to move the price up 2%, by market, across all issuers and networks">
          {markets.map((m, i) => (
            <div
              key={i}
              role="listitem"
              title={`${m.market} · ${m.pair}: +2% depth ${usdCompact(m.costToMoveUp2PctUsd)}, −2% depth ${usdCompact(m.costToMoveDown2PctUsd)}, 24h volume ${usdCompact(m.volume24hUsd)}${m.spreadPct != null ? `, spread ${m.spreadPct.toFixed(2)}%` : ""}`}
              style={{ display: "grid", gridTemplateColumns: "minmax(0,170px) 1fr 64px", gap: 10, alignItems: "center", fontSize: 13, padding: "4px 0" }}
            >
              <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                {m.market} {m.onSolana ? <span className="badge info">Solana</span> : null}
                {m.token === tokenId ? <span className="badge">This token</span> : null}
                <br />
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {m.pair}
                </span>
              </span>
              <span style={{ height: 10, background: "var(--surface2)", borderRadius: "0 4px 4px 0", position: "relative" }}>
                <span
                  style={{
                    position: "absolute",
                    inset: "0 auto 0 0",
                    width: `${Math.max(1.5, ((m.costToMoveUp2PctUsd ?? 0) / max) * 100)}%`,
                    background: "var(--s1)",
                    borderRadius: "0 4px 4px 0",
                  }}
                />
              </span>
              <span className="num" style={{ textAlign: "right" }}>
                {usdCompact(m.costToMoveUp2PctUsd)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="small muted">No market reports order-book depth for this asset.</p>
      )}
      <div style={{ marginTop: 10 }}>
        <SourceLine at={liq.fetchedAt} extra="tickers and onchain pools" />
      </div>
    </div>
  );
}

function ChartSkeleton() {
  return (
    <div aria-busy="true">
      <div className="skel" style={{ width: "100%", height: 220 }} />
      <p className="small muted" style={{ marginTop: 8 }}>
        Loading hourly token and share prices…
      </p>
    </div>
  );
}

function AssetSkeleton() {
  return (
    <div className="grid-rail wide-rail" aria-busy="true" aria-label="Loading asset">
      <div className="card card-pad">
        <div className="skel" style={{ width: "40%", height: 22 }} />
        <div className="skel" style={{ width: "25%", height: 34, marginTop: 14 }} />
        <div className="skel" style={{ width: "100%", height: 220, marginTop: 18 }} />
      </div>
      <div className="card card-pad">
        <div className="skel" style={{ width: "50%" }} />
        <div className="skel" style={{ width: "100%", height: 60, marginTop: 12 }} />
      </div>
    </div>
  );
}
