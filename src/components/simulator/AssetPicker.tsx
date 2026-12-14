"use client";

import { useMemo, useState } from "react";

import type { TokenizedAsset } from "@/lib/types";

import { displayName, shortIssuer, usd, usdCompact } from "../ui/fmt";
import { TokenLogo } from "../ui/TokenLogo";
import { Change } from "../ui/truth";
import { addAsset, available, rebalance, shownWeights } from "./allocation";
import { WeightControl } from "./WeightControl";
import { WhereToBuy } from "../WhereToBuy";

export interface Pick {
  asset: TokenizedAsset;
  /** Share of the portfolio, 0..1. Non-empty portfolios sum to 1. */
  weight: number;
  locked?: boolean;
}

export const MAX_ASSETS = 10;

/** Below this 24h volume, swapping in size will likely move the price. */
const THIN_USD = 100_000;
const PAGE = 12;

/** Categorical slots from the validated chart palette, in fixed order. */
export const SLOT_COLORS = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];
export const slotColor = (i: number) => SLOT_COLORS[i] ?? "var(--muted)";
/** Text colour readable on each slot (yellow takes dark text). */
const slotInk = (i: number) => (i === 3 ? "#0b0b0b" : "#ffffff");

/** One underlying stock or ETF, with all its Solana tokens (most liquid first). */
interface Stock {
  key: string;
  name: string;
  ticker: string | null;
  kind: TokenizedAsset["kind"];
  tokens: TokenizedAsset[];
  lead: TokenizedAsset;
  volume: number;
}

const PRESETS: { id: string; label: string; tickers: string[] }[] = [
  // Broad-market and Big Tech starting points come from the rule-based templates above the picker.
  { id: "ai", label: "AI & chips", tickers: ["NVDA", "AMD", "AVGO", "MU", "PLTR"] },
  { id: "crypto", label: "Crypto stocks", tickers: ["COIN", "MSTR", "CRCL", "HOOD"] },
];

type View = "liquid" | "gainers" | "losers" | "etf";
const VIEWS: { id: View; label: string }[] = [
  { id: "liquid", label: "Most liquid" },
  { id: "gainers", label: "Top gainers" },
  { id: "losers", label: "Top losers" },
  { id: "etf", label: "ETFs" },
];

function groupStocks(assets: TokenizedAsset[]): Stock[] {
  const map = new Map<string, TokenizedAsset[]>();
  for (const a of assets) {
    const k = a.rwaId ?? a.id;
    const list = map.get(k);
    if (list) list.push(a);
    else map.set(k, [a]);
  }
  return [...map.entries()].map(([key, tokens]) => {
    tokens.sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));
    const lead = tokens[0];
    return {
      key,
      name: tokens.map((t) => displayName(t.name)).sort((a, b) => a.length - b.length)[0],
      ticker: lead.ticker,
      kind: lead.kind,
      tokens,
      lead,
      volume: tokens.reduce((s, t) => s + (t.volume24h ?? 0), 0),
    };
  });
}

export function AssetPicker({
  assets,
  assetsAt = null,
  error,
  onRetry,
  picks,
  initial,
  onChange,
}: {
  assets: TokenizedAsset[] | null;
  /** When /api/assets fetched the prices (ISO 8601), shown in the credit line. */
  assetsAt?: string | null;
  error: string | null;
  /** Reloads the asset list after a failure. */
  onRetry?: () => void;
  picks: Pick[];
  initial: number;
  onChange: (picks: Pick[]) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>("liquid");
  const [limit, setLimit] = useState(PAGE);

  const stocks = useMemo(() => (assets ? groupStocks(assets) : []), [assets]);
  const byTicker = useMemo(() => {
    const m = new Map<string, Stock>();
    for (const s of stocks) {
      const t = s.ticker?.toUpperCase();
      if (t && (!m.has(t) || m.get(t)!.volume < s.volume)) m.set(t, s);
    }
    return m;
  }, [stocks]);

  const presets = useMemo(
    () =>
      PRESETS.map((p) => ({ ...p, stocks: p.tickers.map((t) => byTicker.get(t)).filter((s): s is Stock => !!s) })).filter(
        (p) => p.stocks.length >= 2,
      ),
    [byTicker],
  );

  const pickedKeys = new Set(picks.map((p) => p.asset.rwaId ?? p.asset.id));
  const full = picks.length >= MAX_ASSETS;

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    let l = stocks;
    if (q) {
      l = l.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.ticker ?? "").toLowerCase().includes(q) ||
          s.tokens.some((t) => t.symbol.toLowerCase().includes(q) || (t.issuer ?? "").toLowerCase().includes(q)),
      );
    }
    if (view === "etf") l = l.filter((s) => s.kind === "etf");
    const liquidFirst = (a: Stock, b: Stock) => b.volume - a.volume;
    const sorted = [...l];
    if (view === "gainers" || view === "losers") {
      // Movers among tokens that actually trade, so a thin +40% doesn't lead.
      const liquid = sorted.filter((s) => s.volume >= THIN_USD && s.lead.change24h != null);
      const dir = view === "gainers" ? -1 : 1;
      return liquid.sort((a, b) => dir * ((a.lead.change24h ?? 0) - (b.lead.change24h ?? 0)));
    }
    return sorted.sort(liquidFirst);
  }, [stocks, query, view]);

  const units = shownWeights(picks);
  const unlocked = picks.filter(p => !p.locked).length;
  const hasLocks = unlocked < picks.length;
  const freeUnits = available(picks);
  const add = (s: Stock) => {
    if (!full && freeUnits && !pickedKeys.has(s.key)) onChange(addAsset(picks, s.lead));
  };
  const remove = (i: number) => onChange(rebalance(picks.filter((_, j) => j !== i)));
  const applyPreset = (stocksIn: Stock[]) =>
    onChange(rebalance(stocksIn.slice(0, MAX_ASSETS).map(s => ({ asset: s.lead, weight: 1 }))));
  const toggleLock = (index: number) => {
    onChange(picks.map((p, i) => ({
      ...p, locked: i === index ? !p.locked : p.locked, weight: units[i] / 10000,
    })));
  };
  const swapToken = (i: number, id: string) => {
    const stock = stocks.find((s) => s.key === (picks[i].asset.rwaId ?? picks[i].asset.id));
    const token = stock?.tokens.find((t) => t.id === id);
    if (token) onChange(picks.map((p, j) => (j === i ? { ...p, asset: token } : p)));
  };

  return (
    <div className="picker">
      {error ? (
        <p role="alert">
          {error}{" "}
          {onRetry ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
              Try again
            </button>
          ) : null}
        </p>
      ) : null}

      {/* ---- quick start ---- */}
      {presets.length ? (
        <div className="picker-presets">
          <div className="eyebrow">Themes · equal weights</div>
          <div className="preset-row">
            {presets.map((p) => (
              <button key={p.id} type="button" className="btn preset" onClick={() => applyPreset(p.stocks)}>
                <span className="preset-logos" aria-hidden>
                  {p.stocks.slice(0, 4).map((s) => (
                    <TokenLogo key={s.key} src={s.lead.image} label={s.ticker ?? s.lead.symbol} size={22} />
                  ))}
                </span>
                <span className="preset-text">
                  <b>{p.label}</b>
                  <span className="small muted"> · {p.stocks.map((s) => s.ticker).join(" ")}</span>
                </span>
              </button>
            ))}
          </div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>
            Equal weights, using the most traded Solana token for each stock. Replaces your current picks.
          </p>
        </div>
      ) : null}

      <div className="picker-grid">
      {/* ---- the portfolio being built ---- */}
      <div className="picker-portfolio">
        <div className="picker-head">
          <h3>
            Your portfolio <span className="muted small">{picks.length}/{MAX_ASSETS}</span>
          </h3>
          <span className="spacer" />
          {hasLocks && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(picks.map(p => ({ ...p, locked: false })))}>
              Unlock all
            </button>
          )}
          {unlocked > 1 ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange(rebalance(picks, undefined, true))}>
              {hasLocks ? "Equal unlocked" : "Equal weights"}
            </button>
          ) : null}
          {picks.length ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([])}>
              Clear
            </button>
          ) : null}
        </div>

        {picks.length ? (
          <>
            <div className="alloc-bar" role="img" aria-label={picks.map((p, i) => `${p.asset.symbol} ${units[i] / 100}%`).join(", ")}>
              {picks.map((p, i) =>
                p.weight > 0 ? (
                  <span key={p.asset.id} style={{ flex: p.weight, background: slotColor(i), color: slotInk(i) }}>
                    {p.weight >= 0.1 ? p.asset.symbol : ""}
                  </span>
                ) : null,
              )}
            </div>
            <div className="small ink2" aria-live="polite">
              {picks.length === 1 ? "Add another asset to split your investment."
                : !freeUnits ? "100% locked. Unlock a weight to make changes."
                : hasLocks ? `${(10000 - freeUnits) / 100}% locked · ${freeUnits / 100}% ${unlocked === 1 ? "goes to the last asset. Unlock another to adjust." : "shared by unlocked assets."}`
                : "Type a percentage or drag the slider. Lock a weight to keep it fixed."}
            </div>
            <div className="alloc-total small ink2">
              <span>Starting amount</span>
              <b className="num">{usd(initial)} · 100%</b>
            </div>
            <ul className="alloc-list">
              {picks.map((p, i) => {
                const stock = stocks.find((s) => s.key === (p.asset.rwaId ?? p.asset.id));
                const key = p.asset.rwaId ?? p.asset.id;
                const open = expanded === key;
                const remainder = !p.locked && unlocked === 1 && hasLocks;
                return (
                  <li key={p.asset.id}>
                    <div className="alloc-main">
                      <div className="alloc-top">
                        <span className="sw" style={{ background: slotColor(i) }} aria-hidden />
                        <TokenLogo src={p.asset.image} label={p.asset.ticker ?? p.asset.symbol} size={28} />
                        <button type="button" className="btn alloc-name" aria-expanded={open}
                          aria-label={`${stock?.name ?? p.asset.name} · ${p.asset.symbol} token details`}
                          onClick={() => setExpanded(open ? null : key)}>
                          <b>{stock?.name ?? displayName(p.asset.name)} {open ? "▴" : "▾"}</b>
                          <span className="small muted num">{p.asset.symbol} · {usd(initial * p.weight)}</span>
                        </button>
                        {picks.length > 1 && (remainder ? (
                          <span className="small ink2">Remainder</span>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm weight-lock"
                            aria-pressed={!!p.locked}
                            aria-label={`Lock ${p.asset.symbol} weight`}
                            title={`${p.locked ? "Unlock" : "Lock"} ${p.asset.symbol} weight`}
                            onClick={() => toggleLock(i)}
                          >
                            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
                              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                              <rect x="4" y="10" width="16" height="12" rx="3" />
                              <path d={p.locked ? "M7 10V7a5 5 0 0 1 10 0v3" : "M7 10V7a5 5 0 0 1 9.8-1.4"} />
                              <path d="M12 15v2" />
                            </svg>
                          </button>
                        ))}
                        <button type="button" className="btn btn-ghost btn-sm alloc-remove" disabled={remainder}
                          aria-label={`Remove ${p.asset.symbol}`} onClick={() => remove(i)}>✕</button>
                      </div>
                      {picks.length > 1 ? (
                        <WeightControl picks={picks} index={i} units={units[i]} onChange={onChange} />
                      ) : <b className="num">100%</b>}
                      {open && <div className="alloc-meta small">
                        {stock && stock.tokens.length > 1 ? (
                          <label>
                            Token{" "}
                            <select value={p.asset.id} onChange={(e) => swapToken(i, e.target.value)}>
                              {stock.tokens.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.symbol} · {shortIssuer(t.issuer)} · {usdCompact(t.volume24h)} vol
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <span className="muted">
                            {p.asset.symbol} · {shortIssuer(p.asset.issuer)}
                          </span>
                        )}
                        <WhereToBuy asset={p.asset} limit={4} />
                      </div>}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className="small">Start from a ready-made mix, or add stocks and ETFs from the list below.</p>
        )}
      </div>

      {/* ---- browse ---- */}
      <div className="picker-browse">
        <div className="picker-head" style={{ flexWrap: "wrap" }}>
          <input
            className="input"
            type="search"
            style={{ flex: "1 1 220px" }}
            placeholder={assets ? `Search ${stocks.length} stocks and ETFs: NVDA, Tesla, gold…` : "Loading assets from CoinGecko…"}
            value={query}
            disabled={!assets}
            aria-label="Search stocks and ETFs"
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE);
            }}
          />
          <div className="tabs" role="group" aria-label="Sort the list">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                aria-pressed={view === v.id}
                onClick={() => {
                  setView(v.id);
                  setLimit(PAGE);
                }}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        {!assets && !error ? (
          <div aria-busy="true">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="list-row">
                <div className="avatar" />
                <div className="mid">
                  <div className="skel" style={{ width: "45%" }} />
                  <div className="skel" style={{ width: "30%", height: 9, marginTop: 6 }} />
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <ul className="picker-list">
          {list.slice(0, limit).map((s) => {
            const picked = pickedKeys.has(s.key);
            const thin = s.volume < THIN_USD;
            return (
              <li key={s.key} className="list-row">
                <TokenLogo src={s.lead.image} label={s.ticker ?? s.lead.symbol} />
                <div className="mid">
                  <div className="t1">
                    {s.name} {s.kind === "etf" ? <span className="badge">ETF</span> : null}
                  </div>
                  <div className="t2">
                    {s.ticker ?? s.lead.symbol} · {s.tokens.length > 1 ? `${s.tokens.length} tokens` : shortIssuer(s.lead.issuer)} ·{" "}
                    {usdCompact(s.volume)} vol
                    {thin ? (
                      <>
                        {" "}
                        <span className="badge watch" title="Less than $100k traded in 24h: a swap may move the price.">
                          Thin
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="end" style={{ minWidth: 78 }}>
                  <div style={{ fontWeight: 600 }}>{usd(s.lead.price)}</div>
                  <Change pct={s.lead.change24h} />
                </div>
                <button
                  type="button"
                  className={`btn btn-sm ${picked ? "btn-ghost" : "btn-primary"}`}
                  disabled={picked || full || !freeUnits}
                  onClick={() => add(s)}
                  aria-label={picked ? `${s.name} added` : `Add ${s.name}`}
                  style={{ minWidth: 64 }}
                >
                  {picked ? "✓ Added" : "Add"}
                </button>
              </li>
            );
          })}
        </ul>
        {assets && list.length === 0 ? <p className="small" style={{ padding: "8px 4px" }}>Nothing matches “{query}”.</p> : null}
        {list.length > limit ? (
          <div style={{ textAlign: "center", padding: "10px 0 2px" }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLimit((l) => l + PAGE * 2)}>
              Show more ({list.length - limit} left)
            </button>
          </div>
        ) : null}
        {full ? <p className="small">You have {MAX_ASSETS} assets, the most the simulator takes. Remove one to add another.</p> : null}
        <p className="src" style={{ marginTop: 8 }}>
          <span>
            <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
              Data provided by CoinGecko
            </a>
            {assetsAt ? ` · prices as of ${new Date(assetsAt).toISOString().slice(11, 16)} UTC` : ""}. Volume is summed over every Solana token of a stock.
          </span>
        </p>
      </div>
      </div>
    </div>
  );
}
