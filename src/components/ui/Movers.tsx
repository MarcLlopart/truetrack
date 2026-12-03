"use client";

import Link from "next/link";
import { useState } from "react";

import { usd, usdCompact } from "./fmt";
import { TokenLogo } from "./TokenLogo";
import { Change, GapBadge } from "./truth";

/** When the real move was measured: today in the regular session, else pre-market / after hours. */
const MOVE_WHEN: Record<string, string> = { regular: "today", pre: "pre-market", post: "after hours" };

/** A stock with all its Solana tokens, reduced to what a movers row shows. */
export type MoverItem = {
  key: string;
  name: string;
  ticker: string | null;
  leadId: string;
  leadSymbol: string;
  image: string | null;
  price: number | null;
  change: number | null;
  volume: number;
  gapPct: number | null;
  basisDiffers: boolean;
  realChange: number | null;
  realSession: string | null;
  issuers: string[];
};

type Tab = "gainers" | "losers" | "traded";
const TABS: { id: Tab; label: string }[] = [
  { id: "gainers", label: "Gainers" },
  { id: "losers", label: "Losers" },
  { id: "traded", label: "Most traded" },
];

function realChip(m: MoverItem) {
  if (m.realChange == null || !m.realSession) return null;
  const arrow = m.realChange >= 0 ? "▲" : "▼";
  return `Real stock ${arrow}${Math.abs(m.realChange).toFixed(2)}% ${MOVE_WHEN[m.realSession] ?? ""}`;
}

export function MoverRow({ m }: { m: MoverItem }) {
  const sub = m.issuers.length > 1 ? `${m.issuers.length} tokens · ${m.issuers.join(", ")}` : `${m.leadSymbol} · ${m.issuers[0] ?? ""}`;
  const chip = realChip(m);
  return (
    <Link href={`/asset/${m.leadId}`} className="list-row">
      <TokenLogo src={m.image} label={m.ticker ?? m.leadSymbol} />
      <div className="mid">
        <div className="t1">{m.name}</div>
        <div className="t2">{sub}</div>
        {chip ? <span className="reason">{chip}</span> : null}
      </div>
      <div className="cols">
        <span className="col" style={{ width: 150 }}>
          {m.realChange != null ? (
            <>
              <Change pct={m.realChange} /> <span className="muted small">{MOVE_WHEN[m.realSession ?? ""] ?? ""}</span>
            </>
          ) : (
            <span className="muted">—</span>
          )}
        </span>
        <span className="col" style={{ width: 80 }}>
          {usdCompact(m.volume)}
        </span>
        <span className="col" style={{ width: 150 }}>
          <GapBadge gapPct={m.gapPct} basisDiffers={m.basisDiffers} />
        </span>
      </div>
      <div className="end" style={{ minWidth: 86 }}>
        <div style={{ fontWeight: 600 }}>{usd(m.price)}</div>
        <Change pct={m.change} />
      </div>
    </Link>
  );
}

export function MoversTabs({ lists, initial = "losers" }: { lists: Record<Tab, MoverItem[]>; initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial);
  const items = lists[tab];
  return (
    <div className="card" style={{ overflow: "hidden" }}>
      <div className="card-head">
        <h2 style={{ fontSize: 18 }}>What moved</h2>
        <div className="tabs" role="group" aria-label="Sort movers">
          {TABS.map((t) => (
            <button key={t.id} type="button" aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className="badge" title="Only stocks whose tokens traded at least $1M in 24h, so thin markets don't headline.">
          Volume ≥ $1M
        </span>
      </div>
      <div className="list-row hide-mobile" style={{ minHeight: 0, paddingTop: 8, paddingBottom: 8 }} aria-hidden>
        <span className="col-head" style={{ flex: 1 }}>
          Stock
        </span>
        <span className="cols col-head">
          <span className="col" style={{ width: 150 }}>
            Real stock
          </span>
          <span className="col" style={{ width: 80 }}>
            Volume 24h
          </span>
          <span className="col" style={{ width: 150 }}>
            Token vs real
          </span>
        </span>
        <span className="col-head col" style={{ minWidth: 86 }}>
          Token 24h
        </span>
      </div>
      {items.length ? items.map((m) => <MoverRow key={m.key} m={m} />) : <p className="card-pad muted">No liquid movers right now.</p>}
    </div>
  );
}
