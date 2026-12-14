"use client";

import { useState } from "react";

import type { WhereToBuyResponse } from "@/lib/api-types";

import { getJson, pct, usd, usdCompact } from "./format";

interface Props {
  asset: { id: string; mint: string; symbol: string; issuer: string | null };
  /** Max venues shown per group. */
  limit?: number;
}

/** Issuer page plus trade links from Coingecko tickers, loaded when opened. */
export function WhereToBuy({ asset, limit = 6 }: Props) {
  const [data, setData] = useState<WhereToBuyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    if (data || loading) return;
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ id: asset.id, mint: asset.mint, symbol: asset.symbol, issuer: asset.issuer ?? "" });
      setData(await getJson<WhereToBuyResponse>(`/api/where-to-buy?${q}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load trading options.");
    } finally {
      setLoading(false);
    }
  };

  const dex = data?.venues.filter((v) => v.type === "solana-dex").slice(0, limit) ?? [];
  const cex = data?.venues.filter((v) => v.type === "exchange").slice(0, limit) ?? [];

  return (
    <details onToggle={(e) => (e.currentTarget.open ? load() : undefined)}>
      <summary>Where to buy {asset.symbol}</summary>
      {loading ? <p>Loading trading options…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      {data ? (
        <div>
          {data.issuer ? (
            <section>
              <h4>From the issuer: {data.issuer.name}</h4>
              <p>
                <a href={data.issuer.assetUrl ?? data.issuer.url} target="_blank" rel="noopener noreferrer">
                  {data.issuer.assetUrl ? `${asset.symbol} on ${data.issuer.name}` : `${data.issuer.name} products`}
                </a>
              </p>
              <p>
                <strong>Restrictions:</strong> {data.issuer.restrictions}{" "}
                <a href={data.issuer.restrictionsSource} target="_blank" rel="noopener noreferrer">
                  (source)
                </a>
              </p>
            </section>
          ) : (
            <p>Issuer not identified; check the token&apos;s issuer before buying.</p>
          )}

          <VenueTable title="Solana DEX pools" venues={dex} />
          <VenueTable title="Exchanges" venues={cex} />
          {dex.length === 0 && cex.length === 0 ? <p>CoinGecko has no active trading links for this token.</p> : null}

          <p>
            Venues, prices and 24h volume from{" "}
            <a href={data.coingeckoUrl} target="_blank" rel="noopener noreferrer">
              CoinGecko
            </a>{" "}
            tickers. Mint:{" "}
            <a href={data.solscanUrl} target="_blank" rel="noopener noreferrer">
              {asset.mint}
            </a>
            . Availability varies by country. These links are not recommendations.
          </p>
        </div>
      ) : null}
    </details>
  );
}

function VenueTable({ title, venues }: { title: string; venues: WhereToBuyResponse["venues"] }) {
  if (venues.length === 0) return null;
  return (
    <section>
      <h4>{title}</h4>
      <table>
        <thead>
          <tr>
            <th>Venue</th>
            <th>Pair</th>
            <th>Price</th>
            <th>24h volume</th>
            <th>Spread</th>
          </tr>
        </thead>
        <tbody>
          {venues.map((v) => (
            <tr key={`${v.marketId}-${v.tradeUrl}`}>
              <td>
                <a href={v.tradeUrl} target="_blank" rel="noopener noreferrer">
                  {v.market}
                </a>
              </td>
              <td>{v.pair}</td>
              <td>{usd(v.priceUsd)}</td>
              <td>{usdCompact(v.volume24hUsd)}</td>
              <td>{v.spreadPct == null ? "–" : pct(v.spreadPct / 100, 2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
