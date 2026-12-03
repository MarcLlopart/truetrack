"use client";

import { useState } from "react";

import type { PlanResult } from "@/lib/montecarlo";

import { usd, usdCompact } from "../format";
import { slotColor } from "./AssetPicker";
import { H, M, monthLabel, monthTicks, nearestMonth, W } from "./FanChart";
import styles from "./FanChart.module.css";

/** Room on the right for the direct labels at the line ends. */
const RIGHT = 112;

/** Keeps both ends of a long name, so "Portfolio 1" and "Portfolio 1 (copy)" stay distinct. */
const shortName = (s: string) => (s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-7)}` : s);

export interface CompareSeries {
  name: string;
  /** Fixed slot of the portfolio (its colour follows it, never its rank). */
  slot: number;
  result: PlanResult;
}

/** Median value of each compared portfolio over time, on one axis. */
export function CompareChart({ series }: { series: CompareSeries[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const maxMonth = Math.max(...series.map((s) => s.result.months[s.result.months.length - 1]));
  const medians = series.map((s) => s.result.bands[2]);
  const all = medians.flat();
  const lo = Math.min(...all, 0);
  const hi = Math.max(...all);
  const y0 = lo;
  const y1 = hi + (hi - lo) * 0.05 || 1;
  const x = (m: number) => M.left + (m / maxMonth) * (W - M.left - RIGHT);
  const y = (v: number) => M.top + (1 - (v - y0) / (y1 - y0)) * (H - M.top - M.bottom);
  const line = (vals: number[]) => `M${vals.map((v, m) => `${x(m)},${y(v)}`).join("L")}`;
  const yTicks = Array.from({ length: 5 }, (_, i) => y0 + ((y1 - y0) * i) / 4);

  // Direct labels at the line ends, nudged apart so they never overlap.
  const ends = series
    .map((s, i) => ({ i, y: y(medians[i][medians[i].length - 1]) }))
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) ends[k].y = Math.max(ends[k].y, ends[k - 1].y + 14);
  const labelY = new Map(ends.map((e) => [e.i, e.y]));

  return (
    <figure className={styles.chart}>
      <div className={styles.legend}>
        {series.map((s) => (
          <span key={s.slot}>
            <span className={styles.swatch} style={{ background: slotColor(s.slot), height: 3 }} />
            {s.name}
          </span>
        ))}
      </div>
      <svg
        className={styles.svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Median simulated value of ${series.length} portfolios over ${maxMonth} months. ${series
          .map((s, i) => `${s.name}: ${usd(medians[i][medians[i].length - 1], 0)}`)
          .join("; ")}.`}
      >
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={W - RIGHT} y1={y(v)} y2={y(v)} stroke="var(--grid)" />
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
        {series.map((s, i) => (
          <g key={s.slot}>
            <path d={line(medians[i])} fill="none" stroke={slotColor(s.slot)} strokeWidth={2} strokeLinejoin="round" />
            <circle
              cx={x(maxMonth)}
              cy={y(medians[i][medians[i].length - 1])}
              r={4}
              fill={slotColor(s.slot)}
              stroke="var(--surface)"
              strokeWidth={2}
            />
            <text x={W - RIGHT + 10} y={labelY.get(i)} dy="0.32em" fill="var(--ink2)">
              {shortName(s.name)}
            </text>
          </g>
        ))}
        {hover != null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={M.top} y2={H - M.bottom} stroke="var(--axis)" />
            {series.map((s, i) => (
              <circle
                key={s.slot}
                cx={x(hover)}
                cy={y(medians[i][hover])}
                r={4}
                fill={slotColor(s.slot)}
                stroke="var(--surface)"
                strokeWidth={2}
              />
            ))}
          </g>
        ) : null}
        <rect
          x={M.left}
          y={M.top}
          width={W - M.left - RIGHT}
          height={H - M.top - M.bottom}
          fill="transparent"
          onPointerMove={(e) => setHover(nearestMonth(e, maxMonth, RIGHT))}
          onPointerLeave={() => setHover(null)}
        />
      </svg>
      {hover != null ? (
        <div
          className={styles.tooltip}
          style={{
            left: `${(x(hover) / W) * 100}%`,
            top: 24,
            transform: x(hover) > W / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)",
          }}
        >
          <div>
            <strong>{monthLabel(hover, true)} · median</strong>
          </div>
          {series.map((s, i) => (
            <div key={s.slot}>
              <span className={styles.swatch} style={{ background: slotColor(s.slot), height: 3 }} />
              {s.name}: {usd(medians[i][hover], 0)} <span style={{ color: "var(--muted)" }}>(put in {usd(s.result.invested[hover], 0)})</span>
            </div>
          ))}
        </div>
      ) : null}
    </figure>
  );
}
