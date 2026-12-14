"use client";

import { type PointerEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { signedPct, usd } from "./fmt";

export type DriftPointLite = {
  /** ms */
  t: number;
  token: number;
  real: number | null;
  gap: number | null;
  session: "pre" | "regular" | "post" | "closed" | null;
};
export type SessionLite = { session: "pre" | "regular" | "post"; start: number; end: number };

const SESSION_TEXT: Record<string, string> = {
  pre: "Pre-market",
  regular: "Open",
  post: "After hours",
  closed: "Closed",
};

function useWidth<T extends HTMLElement>(initial: number) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceTicks(min: number, max: number, n = 4): number[] {
  const span = max - min || 1;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(6));
  return out;
}

const dayLabel = (t: number) => {
  const d = new Date(t);
  return `${d.toLocaleString("en-US", { weekday: "short", timeZone: "UTC" })} ${d.getUTCDate()}`;
};
const tipTime = (t: number) => {
  const d = new Date(t);
  return `${d.toLocaleString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}, ${d.toISOString().slice(11, 16)} UTC`;
};

type Series = { key: "token" | "real" | "gap"; color: string; label: string };

function Chart({
  points,
  sessions,
  series,
  height,
  yFmt,
  band,
  zero,
  tip,
  ariaLabel,
}: {
  points: DriftPointLite[];
  sessions: SessionLite[];
  series: Series[];
  height: number;
  yFmt: (v: number) => string;
  band?: [number, number];
  zero?: boolean;
  tip: (p: DriftPointLite) => ReactNode;
  ariaLabel: string;
}) {
  const [ref, W] = useWidth<HTMLDivElement>(640);
  const [hover, setHover] = useState<number | null>(null);
  const m = { l: 4, r: 52, t: 10, b: 22 };
  const H = height;
  const x0 = points[0].t;
  const x1 = points[points.length - 1].t;
  const vals: number[] = [];
  for (const p of points) for (const s of series) if (p[s.key] != null) vals.push(p[s.key] as number);
  if (band) vals.push(...band);
  if (zero) vals.push(0);
  let y0 = Math.min(...vals);
  let y1 = Math.max(...vals);
  const pad = (y1 - y0) * 0.08 || 1;
  y0 -= pad;
  y1 += pad;
  const X = (t: number) => m.l + ((t - x0) / (x1 - x0 || 1)) * (W - m.l - m.r);
  const Y = (v: number) => m.t + (1 - (v - y0) / (y1 - y0)) * (H - m.t - m.b);

  // x ticks at UTC midnights, spaced so labels never collide
  const ticks: number[] = [];
  let last = -1e9;
  for (let t = Math.ceil(x0 / 864e5) * 864e5; t <= x1; t += 864e5) {
    const x = X(t);
    if (x - last > 48 && x < W - m.r - 16) {
      ticks.push(t);
      last = x;
    }
  }

  const path = (key: Series["key"]) => {
    let d = "";
    let prevT: number | null = null;
    for (const p of points) {
      const v = p[key];
      if (v == null) {
        prevT = null;
        continue;
      }
      d += `${prevT == null ? "M" : "L"}${X(p.t).toFixed(1)},${Y(v).toFixed(1)}`;
      prevT = p.t;
    }
    return d;
  };

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const px = ((e.clientX - r.left) * W) / r.width;
    let best = 0;
    let bd = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(X(p.t) - px);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    setHover(best);
  };

  const hp = hover != null ? points[hover] : null;
  const tipLeft = hp ? Math.min(X(hp.t) + 12, W - 190) : 0;

  return (
    <div ref={ref} className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={ariaLabel}>
        {sessions.length ? (
          <>
            {/* closed everywhere, then sessions painted over it */}
            <rect x={m.l} y={m.t} width={W - m.l - m.r} height={H - m.t - m.b} fill="var(--closed2)" />
            {sessions
              .filter((s) => s.end > x0 && s.start < x1)
              .map((s, i) => {
                const a = X(Math.max(s.start, x0));
                const b = X(Math.min(s.end, x1));
                return (
                  <g key={i}>
                    <rect x={a} y={m.t} width={Math.max(0, b - a)} height={H - m.t - m.b} fill="var(--surface)" />
                    {s.session !== "regular" ? (
                      <rect x={a} y={m.t} width={Math.max(0, b - a)} height={H - m.t - m.b} fill="var(--closed)" />
                    ) : null}
                  </g>
                );
              })}
          </>
        ) : null}
        {band ? (
          <rect
            x={m.l}
            y={Y(band[1])}
            width={W - m.l - m.r}
            height={Y(band[0]) - Y(band[1])}
            fill="var(--up)"
            opacity={0.1}
          />
        ) : null}
        {niceTicks(y0, y1).map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={Y(v)} y2={Y(v)} stroke="var(--grid)" />
            <text x={W - m.r + 6} y={Y(v) + 3.5}>
              {yFmt(v)}
            </text>
          </g>
        ))}
        <line x1={m.l} x2={W - m.r} y1={H - m.b} y2={H - m.b} stroke="var(--axis)" />
        {zero ? <line x1={m.l} x2={W - m.r} y1={Y(0)} y2={Y(0)} stroke="var(--ink2)" /> : null}
        {ticks.map((t) => (
          <text key={t} x={X(t)} y={H - 6} textAnchor="middle">
            {dayLabel(t)}
          </text>
        ))}
        {series.map((s) => (
          <path
            key={s.key}
            d={path(s.key)}
            fill="none"
            stroke={s.color}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}
        {hp ? (
          <>
            <line x1={X(hp.t)} x2={X(hp.t)} y1={m.t} y2={H - m.b} stroke="var(--ink2)" opacity={0.5} />
            {series.map((s) =>
              hp[s.key] != null ? (
                <circle
                  key={s.key}
                  cx={X(hp.t)}
                  cy={Y(hp[s.key] as number)}
                  r={4.5}
                  fill={s.color}
                  stroke="var(--surface)"
                  strokeWidth={2}
                />
              ) : null,
            )}
          </>
        ) : null}
        <rect
          x={0}
          y={0}
          width={W}
          height={H}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {hp ? (
        <div className="chart-tip" style={{ left: tipLeft, top: 4 }}>
          <b>{tipTime(hp.t)}</b>
          {tip(hp)}
          <div className="r">
            <span>US market</span>
            <span>{hp.session ? SESSION_TEXT[hp.session] : "—"}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function DriftCharts({
  points,
  sessions,
  symbol,
  ticker,
  realSource = null,
}: {
  points: DriftPointLite[];
  sessions: SessionLite[];
  symbol: string;
  ticker: string | null;
  /** Who supplied the real intraday prices (DriftResponse.sources.real). */
  realSource?: string | null;
}) {
  const [interactive, setInteractive] = useState(true);
  const [failed, setFailed] = useState(false);
  const [History, setHistory] = useState<typeof import("./TradingViewHistory").default | null>(null);
  const fallback = useCallback(() => setFailed(true), []);
  useEffect(() => {
    if (points.length < 2) return;
    import("./TradingViewHistory").then((module) => setHistory(() => module.default)).catch(fallback);
  }, [points.length, fallback]);

  if (points.length < 2) return <p className="muted small">Not enough price history yet.</p>;
  const hasReal = points.some((p) => p.real != null);
  const gaps = points.filter((p) => p.gap != null).map((p) => p.gap!);
  const series: Series[] = [{ key: "token", color: "var(--s1)", label: `Token ${symbol}` }];
  if (hasReal) series.push({ key: "real", color: "var(--s2)", label: `${ticker ?? ""} shares` });

  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="legend" style={{ justifyContent: "space-between" }}>
        <span>
          {History && interactive && !failed && <strong>TradingView · </strong>}
          Token prices across issuers · CoinGecko
        </span>
        {History && !failed && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setInteractive((value) => !value)}>
            {interactive ? "Simple chart" : "TradingView chart"}
          </button>
        )}
      </div>
      {History && interactive && !failed ? (
        <History points={points} sessions={sessions} ticker={ticker} realSource={realSource} onError={fallback} />
      ) : (
        <>
          <Chart
            points={points}
            sessions={sessions}
            series={series}
            height={220}
            yFmt={(v) => (v >= 1000 ? v.toFixed(0) : v.toFixed(v % 1 ? 1 : 0))}
            ariaLabel={`Hourly price of ${symbol}${hasReal ? ` and the ${ticker} share price` : ""}`}
            tip={(p) => (
              <>
                <div className="r">
                  <span>Token price</span>
                  <span>{usd(p.token)}</span>
                </div>
                {hasReal ? (
                  <div className="r">
                    <span>{ticker} shares</span>
                    <span>{p.real != null ? usd(p.real) : "— (not trading)"}</span>
                  </div>
                ) : null}
                {p.gap != null ? (
                  <div className="r">
                    <span>Gap</span>
                    <span>{signedPct(p.gap)}</span>
                  </div>
                ) : null}
              </>
            )}
          />
          <div className="legend">
            <span>
              <i className="line" style={{ background: "var(--s1)" }} />
              Combined token price (CoinGecko)
            </span>
            {hasReal ? (
              <span>
                <i className="line" style={{ background: "var(--s2)" }} />
                {ticker} shares{realSource ? ` (${realSource})` : ""}
              </span>
            ) : null}
            {sessions.length ? (
              <>
                <span>
                  <i style={{ background: "var(--closed)", border: "1px solid var(--line)" }} />
                  Pre-market / after hours
                </span>
                <span>
                  <i style={{ background: "var(--closed2)", border: "1px solid var(--line)" }} />
                  US market closed
                </span>
              </>
            ) : null}
          </div>

          {gaps.length > 1 ? (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 4 }}>
                <h3>Gap to the share price</h3>
                <span className="small ink2">
                  Shaded band = tracking (±0.5%). Range this week: {signedPct(Math.min(...gaps))} to{" "}
                  {signedPct(Math.max(...gaps))}.
                </span>
              </div>
              <Chart
                points={points}
                sessions={sessions}
                series={[{ key: "gap", color: "var(--s1)", label: "Gap" }]}
                height={140}
                band={[-0.5, 0.5]}
                zero
                yFmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`}
                ariaLabel={`Gap between ${symbol} and the ${ticker} share price, hourly`}
                tip={(p) => (
                  <div className="r">
                    <span>Price gap</span>
                    <span>{p.gap != null ? signedPct(p.gap) : "— (not trading)"}</span>
                  </div>
                )}
              />
            </div>
          ) : null}
        </>
      )}
      {hasReal && points.some((point) => point.session === "closed") && (
        <p className="small muted">
          Tokens can move while the US market is closed. We leave the share price and gap blank during those hours.
        </p>
      )}
    </div>
  );
}
