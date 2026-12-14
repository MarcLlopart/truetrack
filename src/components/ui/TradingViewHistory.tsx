"use client";

import { useEffect, useRef, useState } from "react";
import {
  createChart,
  CrosshairMode,
  LineSeries,
  LineStyle,
  type AutoscaleInfo,
  type Logical,
  type IChartApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { DriftPointLite, SessionLite } from "./DriftCharts";
import { signedPct, usd } from "./fmt";

const seconds = (ms: number) => Math.floor(ms / 1000) as UTCTimestamp;
const labels = { pre: "Pre-market", regular: "Open", post: "After hours", closed: "Closed" };

type Props = {
  points: DriftPointLite[];
  sessions: SessionLite[];
  ticker: string | null;
  realSource: string | null;
  onError: () => void;
};

// A line series connects adjacent values even across whitespace. Split the line
// whenever a quote is missing so weekends never look like continuous trading.
function segments(points: DriftPointLite[], key: "real" | "gap" | "token") {
  const runs: { time: UTCTimestamp; value: number }[][] = [];
  let previous: number | undefined;
  for (const point of points) {
    const value = point[key];
    if (value == null) {
      previous = undefined;
      continue;
    }
    if (previous == null || point.t - previous > 90 * 60_000) runs.push([]);
    runs[runs.length - 1].push({ time: seconds(point.t), value });
    previous = point.t;
  }
  return runs;
}

function populate(chart: IChartApi, points: DriftPointLite[], sessions: SessionLite[], color: (key: string) => string) {
  const gap = points.filter((p) => p.gap != null).length > 1;
  for (const key of ["token", "real", "gap"] as const) {
    if (key === "gap" && !gap) continue;
    const isGap = key === "gap";
    for (const run of segments(points, key)) {
      const line = chart.addSeries(
        LineSeries,
        {
          color: color(key === "real" ? "s2" : "s1"),
          priceLineVisible: false,
          lastValueVisible: false,
          lineWidth: 2,
          pointMarkersVisible: run.length === 1,
          priceFormat: {
            type: "custom",
            minMove: isGap || run[0].value >= 1 ? 0.01 : 0.0001,
            formatter: (v: number) => (isGap ? signedPct(v) : usd(v)),
          },
          ...(isGap
            ? {
                autoscaleInfoProvider: (base: () => AutoscaleInfo | null) => {
                  const info = base();
                  return {
                    priceRange: {
                      minValue: Math.min(-0.5, info?.priceRange?.minValue ?? 0),
                      maxValue: Math.max(0.5, info?.priceRange?.maxValue ?? 0),
                    },
                  };
                },
              }
            : {}),
        },
        isGap ? 1 : 0,
      );
      line.setData(run);
    }
  }

  const scale = chart.timeScale();
  // Sessions can start between hourly samples. Interpolate the boundary only,
  // never a token or share price.
  function position(ms: number) {
    const i = points.findIndex((p) => p.t >= ms);
    if (i < 0) return points.length - 0.5;
    if (i === 0) return -0.5;
    const start = points[i - 1].t;
    return i - 1 + (ms - start) / (points[i].t - start);
  }
  const spans = sessions
    .filter((s) => s.end > points[0].t && s.start < points[points.length - 1].t)
    .map((s) => ({ from: position(s.start), to: position(s.end), extended: s.session !== "regular" }));
  chart.panes().forEach((pane, index) => {
    const axis = pane.getSeries()[0];
    pane.setStretchFactor(index === 0 ? 2 : 1);
    if (index === 1)
      axis.createPriceLine({
        price: 0,
        color: color("ink2"),
        lineStyle: LineStyle.Dashed,
        lineWidth: 1,
        axisLabelVisible: false,
      });
    pane.attachPrimitive({
      paneViews: () => [
        {
          zOrder: () => "bottom",
          renderer: () => ({
            draw(target) {
              target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
                // TradingView only accepts integer indices. Half-hour boundaries
                // fall between the centres of two hourly samples.
                const origin = scale.logicalToCoordinate(0 as Logical) ?? 0;
                const spacing = (scale.logicalToCoordinate(1 as Logical) ?? origin) - origin;
                const x = (n: number) => origin + n * spacing;
                const fill = (from: number, to: number, key: string) => {
                  context.fillStyle = color(key);
                  context.fillRect(x(from), 0, x(to) - x(from), height);
                };
                if (sessions.length) {
                  let cursor = -0.5;
                  for (const span of spans) {
                    fill(cursor, span.from, "closed2");
                    if (span.extended) fill(span.from, span.to, "closed");
                    cursor = span.to;
                  }
                  fill(cursor, points.length - 0.5, "closed2");
                }
                if (index === 1) {
                  const visible = pane.getSeries().find((line) => line.priceToCoordinate(0) != null);
                  const top = visible?.priceToCoordinate(0.5);
                  const bottom = visible?.priceToCoordinate(-0.5);
                  if (top != null && bottom != null) {
                    context.fillStyle = color("up");
                    context.globalAlpha = 0.12;
                    context.fillRect(0, top, width, bottom - top);
                  }
                }
              });
            },
          }),
        },
      ],
    });
  });
  scale.fitContent();
}

export default function TradingViewHistory({ points, sessions, ticker, realSource, onError }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<IChartApi | null>(null);
  const [hover, setHover] = useState<DriftPointLite | null>(null);
  const gaps = points.flatMap((p) => (p.gap == null ? [] : [p.gap]));
  const hasReal = points.some((p) => p.real != null);

  useEffect(() => {
    const el = host.current!;
    const theme = window.matchMedia("(prefers-color-scheme: dark)");
    function mount() {
      api.current?.remove();
      api.current = null;
      try {
        const styles = getComputedStyle(el);
        const colors = new Map(
          ["surface", "ink2", "grid", "s1", "s2", "closed", "closed2", "up"].map((k) => [
            k,
            styles.getPropertyValue("--" + k).trim(),
          ]),
        );
        const color = (key: string) => colors.get(key)!;
        const chart = createChart(el, {
          autoSize: true,
          layout: { background: { color: color("surface") }, textColor: color("ink2"), fontSize: 11 },
          grid: { vertLines: { visible: false }, horzLines: { color: color("grid") } },
          crosshair: { mode: CrosshairMode.Normal },
          rightPriceScale: { borderVisible: false },
          timeScale: {
            timeVisible: true,
            secondsVisible: false,
            minBarSpacing: 0.1,
            borderColor: color("grid"),
            lockVisibleTimeRangeOnResize: true,
          },
          handleScroll: { vertTouchDrag: false, mouseWheel: false },
          handleScale: { mouseWheel: false },
        });
        api.current = chart;
        populate(chart, points, sessions, color);
        const lookup = new Map(points.map((p) => [seconds(p.t), p]));
        chart.subscribeCrosshairMove(({ time }) =>
          setHover(typeof time === "number" ? (lookup.get(time as UTCTimestamp) ?? null) : null),
        );
      } catch (error) {
        console.warn("Interactive history unavailable", error);
        onError();
      }
    }
    mount();
    theme.addEventListener("change", mount);
    return () => {
      theme.removeEventListener("change", mount);
      api.current?.remove();
      api.current = null;
    };
  }, [points, sessions, onError]);

  const p = hover ?? points[points.length - 1];
  return (
    <div>
      <div className="legend" style={{ marginBottom: 8 }}>
        {[1, 3, 7].map((days) => (
          <button
            key={days}
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => {
              const scale = api.current?.timeScale();
              if (days === 7) scale?.fitContent();
              else {
                const end = points[points.length - 1].t;
                scale?.setVisibleRange({ from: seconds(end - days * 86400000), to: seconds(end) });
              }
            }}
          >
            {days === 7 ? "Full week" : days === 1 ? "24h" : "3 days"}
          </button>
        ))}
        <span>
          {new Date(p.t).toISOString().slice(5, 16).replace("T", " ")} UTC {p.session && "· " + labels[p.session]}
        </span>
      </div>
      <div className="legend">
        <span>
          <i className="line" style={{ background: "var(--s1)" }} />
          Combined {usd(p.token)}
        </span>
        {hasReal && (
          <span>
            <i className="line" style={{ background: "var(--s2)" }} />
            {ticker} shares {p.real == null ? "—" : usd(p.real)}
          </span>
        )}
        {gaps.length > 1 && <span>Gap {signedPct(p.gap)}</span>}
      </div>
      <div
        ref={host}
        role="group"
        aria-label="Hourly prices and price gap in UTC"
        style={{ height: gaps.length > 1 ? "clamp(280px, 42svh, 400px)" : 245, marginBlock: 8 }}
      />
      <div className="legend">
        {sessions.length > 0 && (
          <>
            <span>
              <i style={{ background: "var(--closed)" }} />
              Pre-market / after hours
            </span>
            <span>
              <i style={{ background: "var(--closed2)" }} />
              US market closed
            </span>
          </>
        )}
        {gaps.length > 1 && (
          <span>
            Lower chart · Gap to share price · Green band ±0.5% · Week {signedPct(Math.min(...gaps))} to{" "}
            {signedPct(Math.max(...gaps))}
          </span>
        )}
      </div>
      <div className="small muted" style={{ marginTop: 8 }}>
        CoinGecko{realSource && " · " + realSource} ·{" "}
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">
          TradingView Lightweight Charts™
        </a>{" "}
        © 2026 TradingView, Inc.
      </div>
    </div>
  );
}
