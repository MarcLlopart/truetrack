"use client";

import { useState } from "react";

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

/** Percentile fan of one portfolio's simulated value: 5–95 and 25–75 bands, median, money put in. */
export function FanChart({ result }: { result: PlanResult }) {
  const [hover, setHover] = useState<number | null>(null);
  const { months, bands, invested } = result;
  const [p5, p25, p50, p75, p95] = bands;
  const maxMonth = months[months.length - 1];
  const lo = Math.min(...p5, ...invested);
  const hi = Math.max(...p95, ...invested);
  const pad = (hi - lo) * 0.05 || 1;
  const y0 = Math.max(0, lo - pad);
  const y1 = hi + pad;

  const x = (m: number) => M.left + (m / maxMonth) * (W - M.left - M.right);
  const y = (v: number) => M.top + (1 - (v - y0) / (y1 - y0)) * (H - M.top - M.bottom);
  const area = (upper: number[], lower: number[]) =>
    `M${months.map((m, k) => `${x(m)},${y(upper[k])}`).join("L")}L${months
      .map((m, k) => `${x(m)},${y(lower[k])}`)
      .reverse()
      .join("L")}Z`;
  const line = (vals: number[]) => `M${months.map((m, k) => `${x(m)},${y(vals[k])}`).join("L")}`;

  const yTicks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);
  const last = months.length - 1;

  return (
    <figure className={styles.chart}>
      <div className={styles.legend} aria-hidden>
        <span>
          <span className={styles.swatch} style={{ background: "var(--band-outer)" }} />
          5th–95th percentile
        </span>
        <span>
          <span className={styles.swatch} style={{ background: "var(--band-inner)" }} />
          25th–75th percentile
        </span>
        <span>
          <span className={styles.swatch} style={{ background: "var(--median)", height: 2 }} />
          Median
        </span>
        <span>
          <span className={styles.swatch} style={{ borderTop: "2px dashed var(--ink2)", height: 0 }} />
          Money put in
        </span>
      </div>
      <svg
        className={styles.svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Simulated value over ${maxMonth} months. At the end: median ${usd(p50[last], 0)}, 5th to 95th percentile ${usd(p5[last], 0)} to ${usd(p95[last], 0)}, money put in ${usd(invested[last], 0)}.`}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
            <text x={M.left - 8} y={y(v)} dy="0.32em" textAnchor="end" fill="var(--muted)">
              {usdCompact(v)}
            </text>
          </g>
        ))}
        {monthTicks(maxMonth).map((m) => (
          <text key={m} x={x(m)} y={H - 10} textAnchor="middle" fill="var(--muted)">
            {monthLabel(m)}
          </text>
        ))}
        <path d={area(p95, p5)} fill="var(--band-outer)" />
        <path d={area(p75, p25)} fill="var(--band-inner)" />
        <path d={line(invested)} fill="none" stroke="var(--ink2)" strokeWidth={1.5} strokeDasharray="4 4" />
        <path d={line(p50)} fill="none" stroke="var(--median)" strokeWidth={2} strokeLinejoin="round" />
        {hover != null ? (
          <g>
            <line x1={x(months[hover])} x2={x(months[hover])} y1={M.top} y2={H - M.bottom} stroke="var(--axis)" />
            <circle cx={x(months[hover])} cy={y(p50[hover])} r={4} fill="var(--median)" stroke="var(--surface)" strokeWidth={2} />
          </g>
        ) : null}
        <rect
          x={M.left}
          y={M.top}
          width={W - M.left - M.right}
          height={H - M.top - M.bottom}
          fill="transparent"
          onPointerMove={(e) => setHover(nearestMonth(e, maxMonth))}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {hover != null ? (
        <div
          className={styles.tooltip}
          style={{
            left: `${(x(months[hover]) / W) * 100}%`,
            top: 24,
            transform: x(months[hover]) > W / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)",
          }}
        >
          <div>
            <strong>{monthLabel(months[hover], true)}</strong>
          </div>
          <div>95th: {usd(p95[hover], 0)}</div>
          <div>75th: {usd(p75[hover], 0)}</div>
          <div>Median: {usd(p50[hover], 0)}</div>
          <div>25th: {usd(p25[hover], 0)}</div>
          <div>5th: {usd(p5[hover], 0)}</div>
          <div>Put in: {usd(invested[hover], 0)}</div>
        </div>
      ) : null}
    </figure>
  );
}
