"use client";

import { useEffect, useRef, useState } from "react";

import type { PlanResult } from "@/lib/montecarlo";

import { usd, usdCompact } from "../format";
import styles from "./FanChart.module.css";

export const W = 760;
export const H = 320;
export const M = { top: 12, right: 16, bottom: 32, left: 64 };

/** "today", "month 7", or "year 3" for a month offset. */
export function monthLabel(m: number, long = false): string {
  if (m === 0) return long ? "Today" : "today";
  if (m % 12 === 0) return `${long ? "Year" : "year"} ${m / 12}`;
  return `${long ? "Month" : "month"} ${m}`;
}

/** Evenly spaced x ticks on whole years when the horizon is at least two years. */
export function monthTicks(maxMonth: number): number[] {
  const step = maxMonth >= 24 ? Math.max(12, Math.ceil(maxMonth / 4 / 12) * 12) : Math.max(1, Math.ceil(maxMonth / 4));
  const ticks: number[] = [];
  for (let m = 0; m <= maxMonth; m += step) ticks.push(m);
  return ticks;
}

/** Index of the month nearest the pointer. */
export function nearestMonth(e: React.PointerEvent<SVGRectElement>, maxMonth: number, right = M.right): number {
  const rect = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
  const px = ((e.clientX - rect.left) / rect.width) * W;
  const m = Math.round(((px - M.left) / (W - M.left - right)) * maxMonth);
  return Math.min(maxMonth, Math.max(0, m));
}

/** Smooth SVG path through points (Catmull–Rom as cubic Béziers); passes through every point. */
export function smoothPath(pts: [number, number][], move = true): string {
  if (pts.length < 2) return "";
  let d = `${move ? "M" : "L"}${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[Math.max(0, i - 1)];
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const [x3, y3] = pts[Math.min(pts.length - 1, i + 2)];
    d += `C${x1 + (x2 - x0) / 6},${y1 + (y2 - y0) / 6} ${x2 - (x3 - x1) / 6},${y2 - (y3 - y1) / 6} ${x2},${y2}`;
  }
  return d;
}

const signed = (v: number) => `${v >= 0 ? "+" : "−"}${usd(Math.abs(v), 0)}`;

/**
 * One portfolio's projection, in the style of a savings app: a big median value
 * that follows the pointer, soft 5–95 and 25–75 bands, the money put in as a
 * dashed line, and horizon buttons underneath.
 */
export function ProjectionChart({
  result,
  years,
  onYears,
  horizons,
  children,
}: {
  result: PlanResult;
  years: number;
  onYears: (years: number) => void;
  horizons: readonly number[];
  /** Shown between the headline figures and the chart (the KPI band). */
  children?: React.ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the real width, so the chart keeps its height and text size on phones.
  const boxRef = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(280, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { months, bands, invested, aboveInvested } = result;
  const [p5, p25, p50, p75, p95] = bands;
  const maxMonth = months[months.length - 1];
  const k = hover ?? maxMonth;

  const H2 = W < 500 ? 220 : 260;
  const PAD = { top: 16, right: 12, bottom: 26, left: 12 };
  const lo = Math.min(...p5, ...invested);
  const hi = Math.max(...p95, ...invested);
  const y0 = Math.max(0, lo - (hi - lo) * 0.04);
  const y1 = hi + (hi - lo) * 0.06 || 1;
  const x = (m: number) => PAD.left + (m / maxMonth) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - (v - y0) / (y1 - y0)) * (H2 - PAD.top - PAD.bottom);
  const pts = (vals: number[]) => months.map((m, i) => [x(m), y(vals[i])] as [number, number]);
  const band = (upper: number[], lower: number[]) =>
    `${smoothPath(pts(upper))}${smoothPath(pts(lower).reverse(), false)}Z`;
  const gain = p50[k] - invested[k];
  const gridValues = [0.25, 0.5, 0.75].map((f) => y0 + (y1 - y0) * f);

  return (
    <figure className={styles.projection}>
      <div className={styles.head} aria-live="polite">
        <div className={styles.when}>{hover == null ? `In ${years} ${years === 1 ? "year" : "years"}` : monthLabel(k, true)} · median</div>
        <div className={styles.big}>{usd(p50[k], 0)}</div>
        <div className={styles.sub}>
          {signed(gain)} ({invested[k] > 0 ? `${gain >= 0 ? "+" : "−"}${Math.abs((gain / invested[k]) * 100).toFixed(1)}%` : "n/a"}) on{" "}
          {usd(invested[k], 0)} invested · {Math.round(aboveInvested[k] * 100)}% of simulations above that amount
        </div>
        <div className={styles.range}>
          Middle 50% {usd(p25[k], 0)} – {usd(p75[k], 0)} · Middle 90% {usd(p5[k], 0)} – {usd(p95[k], 0)}
        </div>
      </div>
      {children}
      <div ref={boxRef}>
      <svg
        className={styles.svg}
        viewBox={`0 0 ${W} ${H2}`}
        role="img"
        aria-label={`Projected value over ${maxMonth} months. At the end: median ${usd(p50[maxMonth], 0)}, middle 50% of simulations ${usd(p25[maxMonth], 0)} to ${usd(p75[maxMonth], 0)}, 90% between ${usd(p5[maxMonth], 0)} and ${usd(p95[maxMonth], 0)}, total invested ${usd(invested[maxMonth], 0)}.`}
      >
        <defs>
          <linearGradient id="tt-outer" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: "var(--s1)", stopOpacity: 0.22 }} />
            <stop offset="100%" style={{ stopColor: "var(--s1)", stopOpacity: 0.04 }} />
          </linearGradient>
          <linearGradient id="tt-inner" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" style={{ stopColor: "var(--s1)", stopOpacity: 0.38 }} />
            <stop offset="100%" style={{ stopColor: "var(--s1)", stopOpacity: 0.14 }} />
          </linearGradient>
        </defs>
        {gridValues.map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--grid)" strokeDasharray="2 6" />
            <text x={PAD.left} y={y(v) - 5} fill="var(--muted)">
              {usdCompact(v)}
            </text>
          </g>
        ))}
        <path d={band(p95, p5)} fill="url(#tt-outer)" />
        <path d={band(p75, p25)} fill="url(#tt-inner)" />
        <path d={smoothPath(pts(invested))} fill="none" stroke="var(--ink2)" strokeWidth={1.5} strokeDasharray="5 5" opacity={0.7} />
        <path d={smoothPath(pts(p50))} fill="none" stroke="var(--median)" strokeWidth={2.5} strokeLinecap="round" />
        <text x={PAD.left} y={H2 - 6} fill="var(--muted)">
          Today
        </text>
        <text x={W - PAD.right} y={H2 - 6} textAnchor="end" fill="var(--muted)">
          {monthLabel(maxMonth, true)}
        </text>
        {hover != null ? (
          <g>
            <line x1={x(k)} x2={x(k)} y1={PAD.top} y2={H2 - PAD.bottom} stroke="var(--axis)" />
            <circle cx={x(k)} cy={y(p50[k])} r={5} fill="var(--median)" stroke="var(--surface)" strokeWidth={2} />
          </g>
        ) : (
          <circle cx={x(maxMonth)} cy={y(p50[maxMonth])} r={5} fill="var(--median)" stroke="var(--surface)" strokeWidth={2} />
        )}
        <rect
          x={PAD.left}
          y={0}
          width={W - PAD.left - PAD.right}
          height={H2}
          fill="transparent"
          style={{ touchAction: "pan-y" }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.ownerSVGElement!.getBoundingClientRect();
            const px = ((e.clientX - rect.left) / rect.width) * W;
            const m = Math.round(((px - PAD.left) / (W - PAD.left - PAD.right)) * maxMonth);
            setHover(Math.min(maxMonth, Math.max(0, m)));
          }}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      </div>
      <div className={styles.chips} role="group" aria-label="Horizon">
        {horizons.map((h) => (
          <button key={h} type="button" aria-pressed={h === years} onClick={() => onYears(h)}>
            {h}Y
          </button>
        ))}
      </div>
      <figcaption className={styles.caption}>
        <span>
          <span className={styles.swatch} style={{ background: "var(--median)", height: 3 }} /> Median
        </span>
        <span>
          <span className={styles.swatch} style={{ background: "var(--s1)", opacity: 0.45 }} /> Middle 50%
        </span>
        <span>
          <span className={styles.swatch} style={{ background: "var(--s1)", opacity: 0.18 }} /> Middle 90%
        </span>
        <span>
          <span className={styles.swatch} style={{ borderTop: "2px dashed var(--ink2)", height: 0 }} /> Total invested
        </span>
      </figcaption>
    </figure>
  );
}
