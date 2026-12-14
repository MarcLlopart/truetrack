"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import type { IChartApi, UTCTimestamp } from "lightweight-charts";
import type { CandleHistory, TokenCandle } from "@/lib/api-types";
import { usd } from "./fmt";

type Props = { id: string; symbol: string; issuer: string; children?: ReactNode };

export function AssetHistory({ id, symbol, issuer, children }: Props) {
  const [compare, setCompare] = useState(false);
  const [data, setData] = useState<CandleHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [hover, setHover] = useState<TokenCandle | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<IChartApi | null>(null);

  useEffect(() => {
    // The asset route can stream this card after Next attempts hash navigation.
    if (location.hash === "#chart") document.getElementById("chart")?.scrollIntoView();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fetch(`/api/candles?id=${encodeURIComponent(id)}`, { signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("No candle data");
        const result: CandleHistory = await response.json();
        if (!result.candles.length) throw new Error("No candles");
        if (!signal.aborted) setData(result);
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [id, attempt]);

  useEffect(() => {
    const el = host.current;
    if (!data || !el || compare || failed) return;
    let disposed = false;
    const theme = window.matchMedia("(prefers-color-scheme: dark)");
    async function mount() {
      const { createChart, CandlestickSeries, CrosshairMode } = await import("lightweight-charts");
      if (disposed || !el || !data) return;
      api.current?.remove();
      const styles = getComputedStyle(el);
      const color = (key: string) => styles.getPropertyValue("--" + key).trim();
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
      const precision = data.candles.some(c => c.low < 1) ? 4 : 2;
      const series = chart.addSeries(CandlestickSeries, {
        upColor: color("up"),
        downColor: color("down"),
        wickUpColor: color("up"),
        wickDownColor: color("down"),
        borderVisible: false,
        priceLineVisible: false,
        priceFormat: { type: "price", precision, minMove: 10 ** -precision },
      });
      const byTime = new Map(data.candles.map((c) => [c.time, c]));
      series.setData(data.candles.map((c) => ({ ...c, time: c.time as UTCTimestamp })));
      chart.subscribeCrosshairMove(({ time }) =>
        setHover(typeof time === "number" ? (byTime.get(time) ?? null) : null),
      );
      chart.timeScale().fitContent();
      const count = el.clientWidth < 500 ? 24 : 72;
      if (data.candles.length > count)
        chart.timeScale().setVisibleLogicalRange({ from: data.candles.length - count - 0.5, to: data.candles.length - 0.5 });
    }
    function renderChart() {
      mount().catch(() => {
        if (!disposed) setFailed(true);
      });
    }
    renderChart();
    theme.addEventListener("change", renderChart);
    return () => {
      disposed = true;
      theme.removeEventListener("change", renderChart);
      api.current?.remove();
      api.current = null;
    };
  }, [data, compare, failed]);

  const last = data?.candles.at(-1);
  const candle = hover ?? last;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="tabs" role="group" aria-label="Chart type">
        <button
          aria-pressed={!compare}
          onClick={() => {
            setCompare(false);
            setHover(null);
          }}
        >
          Candles
        </button>
        {children && (
          <button aria-pressed={compare} onClick={() => setCompare(true)}>
            Compare with share
          </button>
        )}
      </div>
      {compare ? (
        children
      ) : failed ? (
        <div className="small ink2">
          Candle data is unavailable for {symbol}.{" "}
          <button
            className="link"
            onClick={() => {
              setData(null);
              setHover(null);
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : !data || !candle || !last ? (
        <div className="small muted" role="status">
          Loading {symbol} candles from CoinGecko…
        </div>
      ) : (
        <>
          <div className="legend" style={{ justifyContent: "space-between" }}>
            <strong>
              {symbol} · {issuer} · {data.hours}h candles
            </strong>
            <div className="tabs" role="group" aria-label="Candle range">
              {[1, 3, 7].map((days) => (
                <button
                  key={days}
                  onClick={() => {
                    const scale = api.current?.timeScale();
                    if (days === 7) scale?.fitContent();
                    else
                      scale?.setVisibleRange({
                        from: (last.time - days * 86400 + data.hours * 3600) as UTCTimestamp,
                        to: last.time as UTCTimestamp,
                      });
                  }}
                >
                  {days === 1 ? "24h" : days + "d"}
                </button>
              ))}
            </div>
          </div>
          <div className="legend num">
            <span>Close time {new Date(candle.time * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</span>
            <span>Open {usd(candle.open)}</span>
            <span>High {usd(candle.high)}</span>
            <span>Low {usd(candle.low)}</span>
            <span>Close {usd(candle.close)}</span>
          </div>
          <div
            ref={host}
            role="group"
            aria-label={`${symbol} USD candlestick chart`}
            style={{ height: "clamp(190px, 48svh, 400px)" }}
          />
          <div className="small muted">
            Data provided by <a href="https://www.coingecko.com/">CoinGecko</a> ·{" "}
            <a href="https://www.tradingview.com/">TradingView Lightweight Charts™</a> © 2026 TradingView, Inc.
          </div>
        </>
      )}
    </div>
  );
}
