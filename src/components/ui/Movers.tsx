"use client";

import Link from "next/link";
import { useId, useState } from "react";

import { signedPct, usd, usdCompact, utcTime } from "./fmt";
import { WhyPanel } from "../home/WhyPanel";
import { TokenLogo } from "./TokenLogo";
import { Change, GapBadge } from "./truth";

/** When the real move was measured: today in the regular session, else pre-market / after hours. */
const MOVE_WHEN: Record<string, string> = { regular: "today", pre: "pre-market", post: "after hours" };
const SESSION_NOW: Record<string, string> = { pre: "in pre-market", post: "after hours", closed: "while the US market was closed" };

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
  /** CoinGecko RWA id of the stock, for the explainer; null when the token isn't linked to one. */
  rwaId?: string | null;
  /** Every token of the stock, for the "Why" row. */
  tokens?: { symbol: string; issuer: string | null; change: number | null }[];
  /** Move since the last US close, from the story's closed-market data (when available). */
  closed?: { movePct: number; closeAt: string; nowSession: "pre" | "post" | "closed" } | null;
};

type Tab = "gainers" | "losers" | "traded";
const TABS: { id: Tab; label: string }[] = [
  { id: "gainers", label: "Gainers" },
  { id: "losers", label: "Losers" },
  { id: "traded", label: "Most traded" },
];

/** Mobile summary under the name: the same labels as the desktop columns. */
function realChip(m: MoverItem) {
  const parts: string[] = [];
  if (m.realChange != null && m.realSession) {
    const arrow = m.realChange >= 0 ? "▲" : "▼";
    parts.push(`Share since close ${arrow}${Math.abs(m.realChange).toFixed(2)}%`);
  }
  if (m.basisDiffers) parts.push("Price gap: basis differs");
  else if (m.gapPct != null) parts.push(`Price gap ${signedPct(m.gapPct)}`);
  return parts.length ? parts.join(" · ") : null;
}

/** One line on what the price gap measures, shown at the top of the Why panel. */
export function gapLine(m: Pick<MoverItem, "gapPct" | "basisDiffers" | "ticker" | "leadSymbol">): string | null {
  if (m.basisDiffers) return `Price gap: ${m.leadSymbol} isn’t priced as one ${m.ticker ?? ""} share, so no gap is shown.`;
  if (m.gapPct == null || !m.ticker) return null;
  return `Price gap: ${m.leadSymbol} is ${Math.abs(m.gapPct).toFixed(2)}% ${m.gapPct >= 0 ? "above" : "below"} the latest ${m.ticker} share price. It compares the latest prices, not the two returns.`;
}

/** Facts already on the page, put side by side. No causes, no news: those need a cited source. */
function whyFacts(m: MoverItem): string[] {
  const out: string[] = [];
  if (m.change != null) {
    if (m.realChange != null && m.ticker && m.realSession) {
      out.push(
        `The tokens moved ${signedPct(m.change)} in 24h. ${m.ticker} shares moved ${signedPct(m.realChange)} ${MOVE_WHEN[m.realSession] ?? ""} (since the previous close).`,
      );
    } else if (m.ticker) {
      out.push(`The tokens moved ${signedPct(m.change)} in 24h. The change in ${m.ticker} shares is unavailable.`);
    } else {
      out.push(`The tokens moved ${signedPct(m.change)} in 24h. There is no public share price to compare with.`);
    }
  }
  const moves = (m.tokens ?? []).filter((t) => t.change != null);
  if (moves.length > 1) {
    const lo = Math.min(...moves.map((t) => t.change!));
    const hi = Math.max(...moves.map((t) => t.change!));
    out.push(
      hi - lo < 1
        ? `All ${moves.length} tokens had similar returns, ranging from ${signedPct(lo)} to ${signedPct(hi)}.`
        : `Returns varied across the ${moves.length} tokens, from ${signedPct(lo)} to ${signedPct(hi)}.`,
    );
  }
  if (m.closed) {
    out.push(
      `Since the US close at ${utcTime(m.closed.closeAt)}, the tokens moved ${signedPct(m.closed.movePct)} ${SESSION_NOW[m.closed.nowSession] ?? ""}.`,
    );
  }
  return out;
}

export function MoverRow({ m }: { m: MoverItem }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const sub = m.issuers.length > 1 ? `${m.issuers.length} tokens · ${m.issuers.join(", ")}` : `${m.leadSymbol} · ${m.issuers[0] ?? ""}`;
  const chip = realChip(m);
  return (
    <div className={`mover${open ? " open" : ""}`}>
      <div className="mover-row">
        <Link href={`/asset/${m.leadId}`} className="mover-name">
          <TokenLogo src={m.image} label={m.ticker ?? m.leadSymbol} />
          <span className="mid">
            <span className="t1">{m.name}</span>
            <span className="t2">{sub}</span>
            {chip ? <span className="reason">{chip}</span> : null}
          </span>
        </Link>
        <span className="c-real">
          {m.realChange != null ? (
            <>
              <Change pct={m.realChange} /> <span className="muted small">{MOVE_WHEN[m.realSession ?? ""] ?? ""}</span>
            </>
          ) : (
            <span className="muted">—</span>
          )}
        </span>
        <span className="c-vol">{usdCompact(m.volume)}</span>
        <span className="c-gap">
          <GapBadge gapPct={m.gapPct} basisDiffers={m.basisDiffers} />
        </span>
        <span className="c-tok">
          <span className="price">{usd(m.price)}</span>
          <Change pct={m.change} />
        </span>
        <button
          type="button"
          className="why-toggle"
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={`Why did ${m.name} move?`}
          onClick={() => setOpen((v) => !v)}
        >
          <span aria-hidden>{open ? "Hide" : "Why"}</span>
        </button>
      </div>
      {open ? (
        <div className="why" id={panelId} role="region" aria-label={`Why ${m.name} moved`}>
          <WhyPanel rwaId={m.rwaId ?? null} fallback={whyFacts(m)} leadId={m.leadId} gapLine={gapLine(m)} />
        </div>
      ) : null}
    </div>
  );
}

export function MoversTabs({ lists, initial = "losers" }: { lists: Record<Tab, MoverItem[]>; initial?: Tab }) {
  const [tab, setTab] = useState<Tab>(initial);
  const items = lists[tab];
  return (
    <div className="card movers" style={{ overflow: "hidden" }}>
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
        <span className="badge" title="Includes stocks with at least $1M in token trading volume over the past 24 hours.">
          Volume ≥ $1M
        </span>
      </div>
      <div className="mover-row movers-head" aria-hidden>
        <span className="col-head">Stock</span>
        <span className="col-head c-real">Share since close</span>
        <span className="col-head c-vol">Volume 24h</span>
        <span className="col-head c-gap">Price gap</span>
        <span className="col-head c-tok">Token 24h</span>
        <span />
      </div>
      {items.length ? items.map((m) => <MoverRow key={m.key} m={m} />) : <p className="card-pad muted">No tokens meet the trading volume threshold right now.</p>}
    </div>
  );
}

