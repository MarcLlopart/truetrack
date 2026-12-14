"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { solscanTxUrl } from "@/lib/addresses";
import type { EventKind, HistoryEvent, WalletHistory } from "@/lib/wallet-history";

import { TokenLogo } from "../ui/TokenLogo";
import { utcTime } from "../ui/fmt";
import { COINGECKO_URL } from "../ui/truth";
import { getJson, num, usd } from "../format";
import { ValueChart, type ValuePoint } from "./ValueChart";

const KIND: Record<EventKind, string> = {
  buy: "Bought",
  sell: "Sold",
  swap_in: "Swapped in",
  swap_out: "Swapped out",
  transfer_in: "Received",
  transfer_out: "Sent",
};

const VALUATION: Record<HistoryEvent["valuation"], string> = {
  paid_usd_stablecoin: "paid in USDC/USDT",
  paid_sol_at_coingecko_daily: "paid in SOL, at CoinGecko's daily SOL price",
  coingecko_daily_price: "at CoinGecko's daily price",
  average_cost: "at average cost",
  none: "no price available",
};

function Money({ v, signed = false }: { v: number | null | undefined; signed?: boolean }) {
  if (v == null || !Number.isFinite(v)) return <span className="muted">$—</span>;
  if (!signed) return <span className="num">{usd(v)}</span>;
  const color = v > 0 ? "var(--up)" : v < 0 ? "var(--down)" : "var(--ink)";
  return (
    <span className="num" style={{ color }}>
      {v > 0 ? "+" : v < 0 ? "−" : ""}
      {usd(Math.abs(v))}
    </span>
  );
}

/** Cost data missing (held before the oldest transaction read): say so, never show 0. */
function Unknown() {
  return <span className="small muted">cost unknown</span>;
}

function Pct({ v }: { v: number | null | undefined }) {
  if (v == null || !Number.isFinite(v)) return <span className="muted">—</span>;
  const color = v > 0 ? "var(--up)" : v < 0 ? "var(--down)" : "var(--ink)";
  return (
    <span className="num" style={{ color }}>
      {v > 0 ? "+" : v < 0 ? "−" : ""}
      {Math.abs(v).toFixed(2)}%
    </span>
  );
}

/** "3 Dec 2026" (UTC), like the rest of the app. */
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";

/**
 * The wallet's history in listed tokenised assets, rebuilt from onchain
 * transactions by /api/wallet/history: value over time, cost basis, PnL and
 * ROI. Every figure comes from that response; unknown costs stay unknown.
 */
export function PortfolioHistory({ owner }: { owner: string }) {
  const [data, setData] = useState<WalletHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    const ctrl = new AbortController();
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        setData(await getJson<WalletHistory>(`/api/wallet/history?owner=${owner}`, { signal: ctrl.signal }));
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setData(null);
        setError(e instanceof Error ? e.message : "Could not load this wallet's history.");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    };
    void run();
    return () => ctrl.abort();
  }, [owner, attempt]);

  const current = data && data.owner === owner ? data : null;

  return (
    <section className="card card-pad" aria-busy={loading}>
      <h2>Performance</h2>
      {loading && !current ? (
        <p className="small ink2">Loading wallet activity…</p>
      ) : null}
      {error ? (
        <p role="alert">
          {error}{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>
            Try again
          </button>
        </p>
      ) : null}
      {current ? <HistoryBody h={current} /> : null}
    </section>
  );
}

function HistoryBody({ h }: { h: WalletHistory }) {
  const assets = h.assets;
  const daily = h.daily;
  const t = h.totals;
  const unknown = t.assetsWithUnknownCost > 0;
  // Held but with no current CoinGecko price: left out of "Value now" (today's chart point is empty too).
  const unpriced = assets.filter((a) => a.quantity > 0 && a.valueUsd == null).map((a) => a.symbol.toUpperCase());

  if (assets.length === 0 && h.events.length === 0) {
    return (
      <p className="small ink2">
        No buys, sells or transfers of listed tokenised stocks or ETFs in the {h.coverage.transactionsRead} transactions
        read for this wallet.
      </p>
    );
  }

  const points: ValuePoint[] = daily.map((d) => ({ date: d.date, valueUsd: d.valueUsd, costBasisUsd: d.costBasisUsd }));
  // Newest first from the API.
  const recent = h.events.slice(0, 12);

  return (
    <div className="stack">
      <div className="grid-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <div className="stat">
          <div className="l">Value now</div>
          <div className="v">
            <Money v={t.valueUsd} />
          </div>
          <div className="h">
            CoinGecko prices
            {unpriced.length
              ? ` · excl. ${unpriced.length <= 3 ? unpriced.join(", ") : `${unpriced.length} assets`}: no current price`
              : ""}
          </div>
        </div>
        <div className="stat">
          <div className="l">Invested</div>
          <div className="v">{t.investedUsd == null && unknown ? <Unknown /> : <Money v={t.investedUsd} />}</div>
          <div className="h">Cost basis <Money v={t.costBasisUsd} /></div>
        </div>
        <div className="stat">
          <div className="l">
            Total profit or loss{t.assetsWithUnknownCost ? ` (excl. ${t.assetsWithUnknownCost} with unknown cost)` : ""}
          </div>
          <div className="v">{t.totalPnlUsd == null && unknown ? <Unknown /> : <Money v={t.totalPnlUsd} signed />}</div>
          <div className="h">
            Realised <Money v={t.realisedPnlUsd} signed /> · unrealised <Money v={t.unrealisedPnlUsd} signed />
          </div>
        </div>
        <div className="stat">
          <div className="l">ROI</div>
          <div className="v">{t.roiPct == null && unknown ? <Unknown /> : <Pct v={t.roiPct} />}</div>
          <div className="h">
            Profit or loss divided by the amount invested
            {t.assetsWithUnknownCost ? ` · excl. ${t.assetsWithUnknownCost} with unknown cost` : ""}
          </div>
        </div>
      </div>
      {t.assetsWithUnknownCost > 0 ? (
        <p className="small ink2">
          {t.assetsWithUnknownCost} asset{t.assetsWithUnknownCost === 1 ? " was" : "s were"} already held before the
          oldest transaction read, at an unknown cost, so {t.assetsWithUnknownCost === 1 ? "it is" : "they are"} left
          out of the cost, PnL and ROI totals.
        </p>
      ) : null}

      {points.length >= 2 ? (
        <div>
          <h3 className="h3" style={{ marginBottom: 6 }}>
            Value over time
          </h3>
          <ValueChart points={points} />
          <p className="small muted">
            End-of-day value of the listed tokenised assets in this wallet at CoinGecko daily closes (today at the current
            price). The cost basis line is left out on days when any holding has an unknown cost.
          </p>
        </div>
      ) : null}

      {assets.length ? (
        <div>
          <h3 className="h3" style={{ marginBottom: 6 }}>
            By asset
          </h3>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Held</th>
                  <th>Avg cost</th>
                  <th>Value</th>
                  <th>Unrealised</th>
                  <th>Realised</th>
                  <th>ROI</th>
                  <th>First bought</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => (
                  <tr key={a.mint}>
                    <td>
                      <Link href={`/asset/${a.coinId}`} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        <TokenLogo src={a.image} label={a.symbol} size={22} />
                        <span>
                          <b>{a.symbol.toUpperCase()}</b> <span className="muted small">{a.issuer ?? ""}</span>
                        </span>
                      </Link>
                      {a.notes.length ? <div className="small muted">{a.notes.join(" ")}</div> : null}
                    </td>
                    <td className="num">{num(a.quantity)}</td>
                    <td>{a.costComplete ? <Money v={a.averageCostUsd} /> : <Unknown />}</td>
                    <td>
                      <Money v={a.valueUsd} />
                    </td>
                    <td>{a.costComplete ? <Money v={a.unrealisedPnlUsd} signed /> : <Unknown />}</td>
                    <td>{a.costComplete ? <Money v={a.realisedPnlUsd} signed /> : <Unknown />}</td>
                    <td>{a.costComplete ? <Pct v={a.roiPct} /> : <Unknown />}</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{day(a.firstBuyAt ?? a.firstAcquiredAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {recent.length ? (
        <div>
          <h3 className="h3" style={{ marginBottom: 6 }}>
            Recent activity
          </h3>
          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>What</th>
                  <th>Amount</th>
                  <th>USD</th>
                  <th>Valued</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((e) => (
                  <tr key={`${e.signature}-${e.coinId}-${e.kind}`}>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>
                      <a href={solscanTxUrl(e.signature)} target="_blank" rel="noopener noreferrer">
                        {day(e.time)}
                      </a>
                    </td>
                    <td>{KIND[e.kind]}</td>
                    <td className="num">
                      {num(e.quantity)} {e.symbol.toUpperCase()}
                    </td>
                    <td>
                      <Money v={e.valueUsd} />
                    </td>
                    <td className="small muted">{VALUATION[e.valuation]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className="small muted">
        <p>
          Based on {h.coverage.transactionsRead.toLocaleString()} transactions ({h.coverage.assetTransactions} touching
          listed assets) from {day(h.coverage.from)} to {day(h.coverage.to)}
          {h.coverage.complete
            ? ", the wallet's full history."
            : `. The ${h.coverage.limit.toLocaleString()}-transaction limit was reached, so older activity is not included.`}
          {h.coverage.skipped.length
            ? ` Skipped: ${h.coverage.skipped.map((s) => `${s.count} ${s.reason}`).join("; ")}.`
            : ""}
        </p>
        <p>
          Method: {h.method.costBasis === "average_cost" ? "average cost basis" : h.method.costBasis}. {h.method.roi}{" "}
          {h.method.valuation}
        </p>
        <p>
          Onchain data: {h.sources.onchain}. Prices: {h.sources.prices},{" "}
          <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">
            data provided by CoinGecko
          </a>
          . Updated {utcTime(h.fetchedAt)}. Not tax or investment advice.
        </p>
      </div>
    </div>
  );
}
