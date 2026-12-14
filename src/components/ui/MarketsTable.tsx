"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { usd, usdCompact } from "./fmt";
import { TokenLogo } from "./TokenLogo";
import { Change, GapBadge } from "./truth";

export type MarketRow = {
  id: string;
  symbol: string;
  name: string;
  issuer: string;
  kind: "stock" | "etf";
  ticker: string | null;
  image: string | null;
  price: number | null;
  change: number | null;
  volume: number | null;
  marketCap: number | null;
  gapPct: number | null;
  basisDiffers: boolean;
};

type Kind = "all" | "stock" | "etf";
type Sort = "volume" | "change" | "gap" | "marketCap";
const PAGE = 50;

const SORTS: { id: Sort; label: string }[] = [
  { id: "volume", label: "Volume" },
  { id: "change", label: "Biggest move" },
  { id: "gap", label: "Largest price gap" },
  { id: "marketCap", label: "Market cap" },
];

export function MarketsTable({ rows }: { rows: MarketRow[] }) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [sort, setSort] = useState<Sort>("volume");
  const [limit, setLimit] = useState(PAGE);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter(
      (r) =>
        (kind === "all" || r.kind === kind) &&
        (!needle ||
          r.symbol.toLowerCase().includes(needle) ||
          r.name.toLowerCase().includes(needle) ||
          (r.ticker ?? "").toLowerCase().includes(needle) ||
          r.issuer.toLowerCase().includes(needle)),
    );
    const key = (r: MarketRow) =>
      sort === "volume"
        ? (r.volume ?? -1)
        : sort === "marketCap"
          ? (r.marketCap ?? -1)
          : sort === "change"
            ? Math.abs(r.change ?? 0)
            : // tokens on a different price basis have no gap; they sort after real gaps
              r.gapPct == null || r.basisDiffers
              ? -1
              : Math.abs(r.gapPct);
    return list.sort((a, b) => key(b) - key(a));
  }, [rows, q, kind, sort]);

  return (
    <div className="card" style={{ overflow: "hidden" }}>
      <div className="card-head">
        <input
          className="input"
          style={{ flex: "1 1 240px", maxWidth: 360 }}
          type="search"
          placeholder={`Search ${rows.length.toLocaleString("en-US")} tokens: NVDA, Tesla, Ondo…`}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(PAGE);
          }}
          aria-label="Search tokens"
        />
        <div className="tabs" role="group" aria-label="Asset type">
          {(["all", "stock", "etf"] as Kind[]).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === "all" ? "All" : k === "stock" ? "Stocks" : "ETFs"}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <label className="small ink2" style={{ display: "flex", gap: 6, alignItems: "center" }}>
          Sort
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
            className="input"
            style={{ width: "auto", padding: "6px 12px", fontSize: 13 }}
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="list-row hide-mobile" style={{ minHeight: 0, paddingTop: 8, paddingBottom: 8 }} aria-hidden>
        <span className="col-head" style={{ flex: 1 }}>
          Token
        </span>
        <span className="cols col-head">
          <span className="col" style={{ width: 90 }}>
            Market cap
          </span>
          <span className="col" style={{ width: 80 }}>
            Volume 24h
          </span>
          <span className="col" style={{ width: 150 }}>
            Price gap
          </span>
        </span>
        <span className="col-head col" style={{ minWidth: 86 }}>
          Price · 24h
        </span>
      </div>

      {filtered.slice(0, limit).map((r) => (
        <Link key={r.id} href={`/asset/${r.id}`} className="list-row">
          <TokenLogo src={r.image} label={r.ticker ?? r.symbol} />
          <div className="mid">
            <div className="t1">{r.name}</div>
            <div className="t2">
              {r.symbol} · {r.issuer} · {r.kind === "etf" ? "ETF" : "Stock"}
            </div>
          </div>
          <div className="cols">
            <span className="col" style={{ width: 90 }}>
              {usdCompact(r.marketCap)}
            </span>
            <span className="col" style={{ width: 80 }}>
              {usdCompact(r.volume)}
            </span>
            <span className="col" style={{ width: 150 }}>
              <GapBadge volume24h={r.volume} gapPct={r.gapPct} basisDiffers={r.basisDiffers} />
            </span>
          </div>
          <div className="end" style={{ minWidth: 86 }}>
            <div style={{ fontWeight: 600 }}>{usd(r.price)}</div>
            <Change pct={r.change} />
          </div>
        </Link>
      ))}

      {filtered.length === 0 ? <p className="card-pad muted">No tokens match “{q}”.</p> : null}
      {filtered.length > limit ? (
        <div className="card-pad" style={{ textAlign: "center" }}>
          <button type="button" className="btn btn-ghost" onClick={() => setLimit((l) => l + PAGE)}>
            Show more ({(filtered.length - limit).toLocaleString("en-US")} left)
          </button>
        </div>
      ) : null}
    </div>
  );
}
