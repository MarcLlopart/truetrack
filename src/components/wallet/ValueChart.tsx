"use client";

import { useEffect, useRef, useState } from "react";

import { usd, usdCompact } from "../format";

export interface ValuePoint {
  date: string;
  valueUsd: number | null;
  /** Average-cost basis of holdings at end of day, when the data has it. */
  costBasisUsd?: number | null;
}

const H = 240;
const M = { top: 12, right: 12, bottom: 28, left: 58 };

/** "3 Dec" from "2026-12-03" (UTC). */
const shortDate = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/**
 * Portfolio value over time (one line), plus the cost basis as a dashed line
 * when the data provides it. Days without a value leave a gap: nothing is
 * interpolated. Hover shows the day's figures.
 */
export function ValueChart({ points }: { points: ValuePoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the real width so 11px axis labels stay 11px on phones (a fixed viewBox would shrink them).
  const box = useRef<HTMLElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const hasCost = points.some((p) => p.costBasisUsd != null);
  const values = points.flatMap((p) => [p.valueUsd, hasCost ? (p.costBasisUsd ?? null) : null]).filter((v): v is number => v != null);
  if (points.length < 2 || values.length === 0) return null;

  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pad = (hi - lo) * 0.08 || hi * 0.05 || 1;
  const y0 = Math.max(0, lo - pad);
  const y1 = hi + pad;
  const n = points.length;
  const x = (i: number) => M.left + (i / (n - 1)) * (W - M.left - M.right);
  const y = (v: number) => M.top + (1 - (v - y0) / (y1 - y0)) * (H - M.top - M.bottom);

  // Break the line wherever a day has no value.
  const path = (get: (p: ValuePoint) => number | null | undefined) => {
    let d = "";
    let pen = false;
    points.forEach((p, i) => {
      const v = get(p);
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const yTicks = Array.from({ length: 4 }, (_, i) => y0 + ((y1 - y0) * i) / 3);
  const xTicks = W < 480 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
  const p = hover != null ? points[hover] : null;

  return (
    <figure ref={box} style={{ position: "relative", margin: 0 }}>
      {hasCost ? (
        <div className="small ink2" style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 4 }} aria-hidden>
          <span>
            <span style={{ display: "inline-block", width: 14, height: 2, background: "var(--s1)", verticalAlign: "middle", marginRight: 6 }} />
            Value
          </span>
          <span>
            <span style={{ display: "inline-block", width: 14, borderTop: "2px dashed var(--muted)", verticalAlign: "middle", marginRight: 6 }} />
            Cost basis
          </span>
        </div>
      ) : null}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        height={H}
        style={{ display: "block", width: "100%", font: "11px var(--font)" }}
        role="img"
        aria-label={`Portfolio value from ${points[0].date} to ${points[n - 1].date}.`}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
            <text x={M.left - 8} y={y(v)} dy="0.32em" textAnchor="end" fill="var(--muted)">
              {usdCompact(v)}
            </text>
          </g>
        ))}
        {xTicks.map((i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fill="var(--muted)">
            {shortDate(points[i].date)}
          </text>
        ))}
        {hasCost ? (
          <path d={path((q) => q.costBasisUsd)} fill="none" stroke="var(--muted)" strokeWidth={2} strokeDasharray="5 4" />
        ) : null}
        <path d={path((q) => q.valueUsd)} fill="none" stroke="var(--s1)" strokeWidth={2} strokeLinejoin="round" />
        {hover != null && p?.valueUsd != null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={H - M.bottom} stroke="var(--axis)" />
            <circle cx={x(hover)} cy={y(p.valueUsd)} r={4} fill="var(--s1)" stroke="var(--surface)" strokeWidth={2} />
          </g>
        ) : null}
        <rect
          x={M.left}
          y={M.top}
          width={W - M.left - M.right}
          height={H - M.top - M.bottom}
          fill="transparent"
          onPointerMove={(e) => {
            const r = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            const i = Math.round(((px - M.left) / (W - M.left - M.right)) * (n - 1));
            setHover(Math.min(n - 1, Math.max(0, i)));
          }}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {p && hover != null ? (
        <div
          style={{
            position: "absolute",
            top: hasCost ? 28 : 8,
            left: `${(x(hover) / W) * 100}%`,
            transform: x(hover) > W / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)",
            pointerEvents: "none",
            background: "var(--surface)",
            color: "var(--ink)",
            border: "1px solid var(--line)",
            borderRadius: 8,
            padding: "6px 8px",
            fontSize: 12,
            whiteSpace: "nowrap",
            boxShadow: "var(--shadow)",
          }}
        >
          <div>
            <b>{shortDate(p.date)} {p.date.slice(0, 4)}</b>
          </div>
          <div>Value: {p.valueUsd == null ? "no price" : usd(p.valueUsd)}</div>
          {hasCost ? <div>Cost basis: {p.costBasisUsd == null ? "unknown" : usd(p.costBasisUsd)}</div> : null}
        </div>
      ) : null}
    </figure>
  );
}
