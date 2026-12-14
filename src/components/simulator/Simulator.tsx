"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  atHorizon,
  DEFAULT_SEED,
  estimateFromHistories,
  PERCENTILES,
  simulatePlan,
  type AssetHistoryInput,
  type Estimates,
  type PlanResult,
} from "@/lib/montecarlo";
import type { AssetsResponse, TokenizedAsset } from "@/lib/types";

import { getJson, isoDate, pct, usd } from "../format";
import { ConnectWallet } from "../wallet/ConnectWallet";
import { useWallet } from "../wallet/wallet-context";
import { AssetPicker, MAX_ASSETS, slotColor, type Pick } from "./AssetPicker";
import { CompareChart } from "./CompareChart";
import { CompareKpiCells, SimKpis } from "./SimKpis";
import { monthLabel, ProjectionChart } from "./FanChart";
import {
  DEFAULT_SETTINGS,
  HORIZON_YEARS,
  loadPlans,
  MAX_PLANS,
  newPlan,
  PATH_COUNTS,
  savePlans,
  SIMULATED_YEARS,
  type Plan,
  type Settings,
} from "./plans";
import styles from "./Simulator.module.css";
import { SwapPlan } from "./SwapPlan";
import { Templates } from "./Templates";

interface RunItem {
  planId: string;
  slot: number;
  name: string;
  picks: Pick[];
  estimates: Estimates;
  result: PlanResult;
}

interface Run {
  signature: string;
  settings: Settings;
  items: RunItem[];
  /** Portfolios that could not be simulated, with the reason. */
  errors: string[];
  source: string;
}

/** What a run depends on; when it changes, shown results are out of date. The horizon isn't: it only changes the view. */
function signatureOf(plans: Plan[], settings: Settings): string {
  return JSON.stringify([
    [settings.historyDays, settings.drift, settings.paths],
    plans.map((p) => [p.id, p.name, p.initial, p.monthly, p.picks.map((k) => [k.asset.id, k.weight])]),
  ]);
}

const hasWeights = (p: Plan) => p.picks.some((k) => k.weight > 0);

export function Simulator() {
  const { address } = useWallet();
  const [assets, setAssets] = useState<TokenizedAsset[] | null>(null);
  const [assetsError, setAssetsError] = useState<string | null>(null);
  const [assetsAt, setAssetsAt] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plan[]>(() => [newPlan([])]);
  const [activeId, setActiveId] = useState<string>(() => plans[0].id);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  /** True once saved plans have been read, so the first save can't overwrite them. */
  const [restored, setRestored] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const settingsRef = useRef<HTMLDetailsElement>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const resultsRef = useRef<HTMLDivElement>(null);

  // A fresh run takes you straight to its results.
  useEffect(() => {
    if (run) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [run]);
  const [detailId, setDetailId] = useState<string | null>(null);

  // Bumped by "Try again" to reload the asset list without reloading the page.
  const [assetsAttempt, setAssetsAttempt] = useState(0);
  const retryAssets = useCallback(() => {
    setAssetsError(null);
    setAssetsAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    getJson<AssetsResponse>("/api/assets")
      .then((d) => {
        const list = d.assets.filter((a) => a.price != null);
        setAssets(list);
        setAssetsAt(d.fetchedAt);
        const saved = loadPlans(list);
        let restoredPlans = saved?.plans ?? null;
        // "Simulate with it" links (e.g. from a mover's explanation) arrive as ?add=<coinId>.
        const addId = new URLSearchParams(window.location.search).get("add");
        const toAdd = addId ? list.find((a) => a.id === addId) : undefined;
        let activeIdx = saved ? saved.active : 0;
        if (toAdd) {
          // Asset pages and mover rows link here with the exact token (issuer) to add.
          const base = restoredPlans ?? [newPlan([])];
          const target = base[activeIdx];
          const sameUnderlying = (k: { asset: { id: string; rwaId: string | null } }) =>
            (k.asset.rwaId ?? k.asset.id) === (toAdd.rwaId ?? toAdd.id);
          const existing = target.picks.find(sameUnderlying);
          let updated: Plan | null = null;
          if (existing && existing.asset.id !== toAdd.id) {
            // Same stock from another issuer: switch to the issuer the visitor came from, keeping the weight.
            updated = { ...target, picks: target.picks.map((k) => (k === existing ? { ...k, asset: toAdd } : k)) };
          } else if (!existing && target.picks.length < MAX_ASSETS) {
            // Give the new asset an equal share and scale the saved weights down, keeping their proportions.
            const share = 1 / (target.picks.length + 1);
            const total = target.picks.reduce((a, k) => a + k.weight, 0);
            const scaled = target.picks.map((k) => ({ ...k, weight: total > 0 ? (k.weight / total) * (1 - share) : share }));
            updated = { ...target, picks: [...scaled, { asset: toAdd, weight: share }] };
          }
          if (updated) {
            const next = updated;
            restoredPlans = base.map((p, i) => (i === activeIdx ? next : p));
          } else if (!existing && base.length < MAX_PLANS) {
            // The active portfolio is full: start a new one with this asset, leaving saved ones as they were.
            const fresh = { ...newPlan(base, target), picks: [{ asset: toAdd, weight: 1 }] };
            restoredPlans = [...base, fresh];
            activeIdx = restoredPlans.length - 1;
          } else {
            restoredPlans = base;
          }
          window.history.replaceState(null, "", window.location.pathname);
        }
        if (restoredPlans) {
          setPlans(restoredPlans);
          setActiveId(restoredPlans[activeIdx].id);
        }
        if (saved) setSettings(saved.settings);
        setRestored(true);
      })
      .catch((e) => setAssetsError(e instanceof Error ? e.message : "Could not load assets."));
  }, [assetsAttempt]);

  useEffect(() => {
    if (!restored) return;
    savePlans(
      plans,
      Math.max(0, plans.findIndex((p) => p.id === activeId)),
      settings,
    );
  }, [restored, plans, activeId, settings]);

  const plan = plans.find((p) => p.id === activeId) ?? plans[0];
  const update = (patch: Partial<Plan>) => setPlans((ps) => ps.map((p) => (p.id === plan.id ? { ...p, ...patch } : p)));
  const set = (patch: Partial<Settings>) => setSettings((s) => ({ ...s, ...patch }));

  const addPlan = (duplicate: boolean) => {
    const fresh = newPlan(plans, plan);
    const next = duplicate
      ? { ...fresh, name: `${plan.name.slice(0, 33)} (copy)`, picks: plan.picks.map((k) => ({ ...k })) }
      : fresh;
    setPlans((ps) => [...ps, next]);
    setActiveId(next.id);
  };
  const removePlan = () => {
    const rest = plans.filter((p) => p.id !== plan.id);
    setPlans(rest);
    setActiveId(rest[0].id);
  };

  const signature = signatureOf(plans, settings);
  const runnable = plans.filter(hasWeights);

  const runSimulation = async () => {
    setRunning(true);
    setError(null);
    const items: RunItem[] = [];
    const errors: string[] = [];
    let source = "";
    try {
      for (const p of runnable) {
        try {
          const chosen = p.picks.filter((k) => k.weight > 0);
          const ids = chosen.map((k) => k.asset.id).join(",");
          const mode = settings.historyDays === "auto" ? "mode=auto" : `mode=token&days=${settings.historyDays}`;
          const history = await getJson<{ assets: AssetHistoryInput[]; attribution: string }>(
            `/api/sim-history?ids=${ids}&${mode}`,
          );
          source = history.attribution;
          const estimates = estimateFromHistories(history.assets);
          // Let the "Running…" state paint before the CPU-heavy part.
          await new Promise((r) => setTimeout(r, 0));
          const result = simulatePlan({
            estimates,
            weights: chosen.map((k) => k.weight),
            initial: p.initial,
            monthly: p.monthly,
            // Always the full span; the horizon buttons show any part of it without a re-run.
            months: SIMULATED_YEARS * 12,
            paths: settings.paths,
            drift: settings.drift,
            // Same seed for every portfolio: common random numbers make the comparison fair.
            seed: DEFAULT_SEED,
          });
          items.push({ planId: p.id, slot: p.slot, name: p.name, picks: chosen, estimates, result });
        } catch (e) {
          errors.push(`${p.name}: ${e instanceof Error ? e.message : "simulation failed."}`);
        }
      }
      if (items.length === 0) throw new Error(errors.join(" ") || "Nothing to simulate.");
      setRun({ signature, settings, items, errors, source });
      setDetailId((id) => (items.some((i) => i.planId === id) ? id : (items.find((i) => i.planId === plan.id) ?? items[0]).planId));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Simulation failed.");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <section className="card card-pad">
        <div className="eyebrow accent">Step 1</div>
        <h2>Build your portfolios</h2>
        <p className="small">
          Choose up to 10 assets and set each one’s share of the portfolio. Add a monthly contribution if you like. You can compare up to {MAX_PLANS} portfolios, saved in this browser.
        </p>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", margin: "12px 0" }}>
          <div className="tabs" role="group" aria-label="Your portfolios">
            {plans.map((p) => (
              <button key={p.id} type="button" aria-pressed={p.id === plan.id} onClick={() => setActiveId(p.id)}>
                <span
                  aria-hidden
                  style={{
                    display: "inline-block",
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    marginRight: 6,
                    background: slotColor(p.slot),
                  }}
                />
                {p.name}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-secondary btn-sm" disabled={plans.length >= MAX_PLANS} onClick={() => addPlan(false)}>
            + New
          </button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={plans.length >= MAX_PLANS} onClick={() => addPlan(true)}>
            Duplicate
          </button>
          {plans.length > 1 ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={removePlan}>
              Delete
            </button>
          ) : null}
        </div>

        <div className="form-grid">
          <label className="field">
            <span>Name</span>
            <input value={plan.name} maxLength={40} onChange={(e) => update({ name: e.target.value })} />
          </label>
          <label className="field">
            <span>Starting amount (USD)</span>
            <input
              type="number"
              min={0}
              step={100}
              value={plan.initial}
              onChange={(e) => update({ initial: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label className="field">
            <span>Monthly addition (USD)</span>
            <input
              type="number"
              min={0}
              step={50}
              value={plan.monthly}
              onChange={(e) => update({ monthly: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
        </div>

        <Templates
          assets={assets}
          address={address}
          onApply={(picks, name) =>
            // Take the template's name only while the portfolio still has a default or template name.
            update({ picks, name: /^(Portfolio \d+|Broad market|Big Tech|Lower volatility|Diversified risk parity|My wallet)$/.test(plan.name) ? name : plan.name })
          }
        />

        <AssetPicker assets={assets} assetsAt={assetsAt} error={assetsError} onRetry={retryAssets} picks={plan.picks} onChange={(picks) => update({ picks })} />
      </section>

      <details
        className="card card-pad"
        ref={settingsRef}
        open={advancedOpen}
        onToggle={(e) => setAdvancedOpen(e.currentTarget.open)}
      >
        <summary>
          <strong>Advanced</strong>{" "}
          <span className="small ink2">
            {settings.drift === "zero" ? "no growth" : "historical returns"} ·{" "}
            {settings.historyDays === "auto" ? "stock history when tracked" : `token prices, ${settings.historyDays} days`} ·{" "}
            {settings.paths.toLocaleString()} simulations
          </span>
        </summary>
        <div className="form-grid" style={{ marginTop: 12 }}>
          <label className="field">
            <span>Expected return</span>
            <select value={settings.drift} onChange={(e) => set({ drift: e.target.value === "zero" ? "zero" : "historical" })}>
              <option value="historical">Historical average return</option>
              <option value="zero">No growth: volatility only</option>
            </select>
          </label>
          <label className="field">
            <span>History window</span>
            <select
              value={String(settings.historyDays)}
              onChange={(e) => set({ historyDays: e.target.value === "180" ? 180 : e.target.value === "365" ? 365 : "auto" })}
            >
              <option value="auto">Use up to 10 years of share prices when the token tracks them closely</option>
              <option value="365">Token prices only: last 365 days</option>
              <option value="180">Token prices only: last 180 days</option>
            </select>
          </label>
          <label className="field">
            <span>Simulations per portfolio</span>
            <select value={settings.paths} onChange={(e) => set({ paths: Number(e.target.value) })}>
              {PATH_COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        </div>
      </details>

      <RunBar
        plans={plans}
        runnable={runnable}
        plan={plan}
        settings={settings}
        running={running}
        state={!run ? "none" : run.signature === signature ? "fresh" : "stale"}
        onRun={runSimulation}
        onShowResults={() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
        onShowSettings={() => {
          setAdvancedOpen(true);
          settingsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />
      {error ? <p role="alert">{error}</p> : null}

      <div ref={resultsRef}>
        {run ? (
          <Results
            run={run}
            stale={run.signature !== signature}
            detailId={detailId ?? run.items[0].planId}
            onDetail={setDetailId}
            years={settings.years}
            onYears={(years) => set({ years })}
          />
        ) : null}
      </div>

      <section className="card card-pad">
        <div className="eyebrow accent">Step 3</div>
        <h2>Buy with USDC</h2>
        <ConnectWallet />
        {address && plan.picks.length ? <SwapPlan address={address} items={plan.picks} /> : null}
        {!address ? (
          <p className="small">Connect a wallet to review and sign swaps for {plan.name}.</p>
        ) : null}
      </section>
    </div>
  );
}

const money = (v: number) => usd(v, 0);

/**
 * The one way to run: pinned to the bottom of the screen while you build, at rest
 * after the settings once you scroll there. Says what will run, and after a run
 * either takes you to the results or offers to update them.
 */
function RunBar({
  plans,
  runnable,
  plan,
  settings,
  running,
  state,
  onRun,
  onShowResults,
  onShowSettings,
}: {
  plans: Plan[];
  runnable: Plan[];
  plan: Plan;
  settings: Settings;
  running: boolean;
  state: "none" | "fresh" | "stale";
  onRun: () => void;
  onShowResults: () => void;
  onShowSettings: () => void;
}) {
  const assets = plan.picks.filter((k) => k.weight > 0).length;
  const title =
    runnable.length > 1
      ? `${runnable.length} portfolios to compare`
      : runnable.length === 1
        ? `${runnable[0].name} · ${runnable[0].picks.filter((k) => k.weight > 0).length} assets`
        : `${plan.name} · ${assets ? `${assets} assets` : "no assets yet"}`;
  const detail =
    runnable.length > 1
      ? plans.length > runnable.length
        ? "Portfolios with no assets are skipped"
        : "Same scenarios for each"
      : `${money(plan.initial)}${plan.monthly ? ` + ${money(plan.monthly)}/mo` : ""}`;
  const label = running
    ? "Running…"
    : runnable.length === 0
      ? "Add assets"
      : state === "fresh"
        ? "See results ↓"
        : state === "stale"
          ? "Update results"
          : runnable.length > 1
            ? `Compare ${runnable.length}`
            : "Simulate";

  return (
    <div className={styles.bar} role="region" aria-label="Run the simulation">
      <div className={styles.summary}>
        <strong>{title}</strong>
        <span>
          {detail} · {settings.drift === "zero" ? "no growth" : "historical returns"} ·{" "}
          <button type="button" className={styles.settingsLink} onClick={onShowSettings}>
            Settings
          </button>
        </span>
      </div>
      <button
        type="button"
        className={`btn btn-primary ${styles.go}`}
        disabled={running || runnable.length === 0}
        onClick={state === "fresh" ? onShowResults : onRun}
      >
        {label}
      </button>
    </div>
  );
}

function Results({
  run: fullRun,
  stale,
  detailId,
  onDetail,
  years,
  onYears,
}: {
  run: Run;
  stale: boolean;
  detailId: string;
  onDetail: (id: string) => void;
  years: number;
  onYears: (years: number) => void;
}) {
  // Every run covers SIMULATED_YEARS; show it cut at the chosen horizon.
  const run = { ...fullRun, items: fullRun.items.map((i) => ({ ...i, result: atHorizon(i.result, years * 12) })) };
  const item = run.items.find((i) => i.planId === detailId) ?? run.items[0];
  const { result, estimates: est, picks } = item;
  const compare = run.items.length > 1;
  const weightSum = picks.reduce((s, q) => s + q.weight, 0);

  return (
    <section className="card card-pad">
      <div className="eyebrow accent">Result</div>
      <h2>
        Simulated value after {years} {years === 1 ? "year" : "years"}
      </h2>
      <p className="small ink2" role="status">
        {stale
          ? "Inputs changed since this run. Run again to update these results."
          : `${result.paths.toLocaleString()} simulations per portfolio using the same random draws.`}
      </p>
      {run.errors.map((e) => (
        <p key={e} className="warnbox">
          {e}
        </p>
      ))}

      {compare ? (
        <>
          <h3>Compare</h3>
          <CompareChart series={run.items.map((i) => ({ name: i.name, slot: i.slot, result: i.result }))} />
          <table>
            <thead>
              <tr>
                <th>Portfolio</th>
                <th>Invested</th>
                <th>Bad case · 5th</th>
                <th>Median</th>
                <th>Good case · 95th</th>
                <th>Chance of a gain</th>
                <th>Median return / yr</th>
                <th>Volatility / yr</th>
                <th>Typical worst drop</th>
                <th>Days of history</th>
              </tr>
            </thead>
            <tbody>
              {run.items.map((i) => (
                <tr key={i.planId}>
                  <td>
                    <span
                      aria-hidden
                      style={{ display: "inline-block", width: 8, height: 8, borderRadius: 4, marginRight: 6, background: slotColor(i.slot) }}
                    />
                    {i.name}
                  </td>
                  <td>{usd(i.result.final.invested, 0)}</td>
                  <td>{usd(i.result.final.percentiles[5], 0)}</td>
                  <td>{usd(i.result.final.percentiles[50], 0)}</td>
                  <td>{usd(i.result.final.percentiles[95], 0)}</td>
                  <td>{pct(i.result.final.probabilityAboveInvested, 0)}</td>
                  <CompareKpiCells result={i.result} />
                  <td>{i.estimates.observations}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="tabs" role="group" aria-label="Show details for" style={{ marginTop: 16 }}>
            {run.items.map((i) => (
              <button key={i.planId} type="button" aria-pressed={i.planId === item.planId} onClick={() => onDetail(i.planId)}>
                {i.name}
              </button>
            ))}
          </div>
          <h3>{item.name}</h3>
        </>
      ) : null}

      <ProjectionChart result={result} years={years} onYears={onYears} horizons={HORIZON_YEARS}>
        <SimKpis result={result} estimates={est} years={years} />
      </ProjectionChart>
      <p className="small ink2">
        <strong>A simulation, not a forecast or investment advice.</strong>{" "}
        {run.settings.drift === "zero"
          ? "The model uses past volatility and assumes no growth."
          : "The model uses historical returns and volatility."}
        {" "}{est.historySummary ?? `Token prices from ${isoDate(est.start)} to ${isoDate(est.end)}`}. Actual results may fall outside the ranges shown.
        {run.settings.drift !== "zero" && est.zeroDrift?.some(Boolean)
          ? ` The model assumes no growth for ${est.assets!.filter((a) => a.zeroDrift).map((a) => a.symbol).join(", ")} because their price history is short.`
          : ""}
      </p>

      <details>
        <summary>Table view</summary>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Invested</th>
              {PERCENTILES.map((p) => (
                <th key={p}>{p === 50 ? "Median" : `${p}th`}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.months
              .filter((m) => (result.months.length > 25 ? m % 12 === 0 : true) || m === result.months.length - 1)
              .map((m) => (
                <tr key={m}>
                  <td>{monthLabel(m, true)}</td>
                  <td>{usd(result.invested[m], 0)}</td>
                  {result.bands.map((b, j) => (
                    <td key={j}>{usd(b[m], 0)}</td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </details>

      <details>
      <summary>How this was calculated</summary>
      <h3>How past prices shape the simulation</h3>
      <p className="small ink2">
        Portfolio as modelled: {pct(result.annualReturn)} a year (log return{run.settings.drift === "zero" ? ", no growth" : ""}),{" "}
        {pct(result.annualVol)} volatility a year.
      </p>
      <table>
        <thead>
          <tr>
            <th>Asset</th>
            <th>Weight</th>
            <th>Return a year (log, historical)</th>
            <th>Volatility a year</th>
            <th>History used</th>
          </tr>
        </thead>
        <tbody>
          {picks.map((p, i) => (
            <tr key={p.asset.id}>
              <td>{p.asset.symbol}</td>
              <td>{pct(p.weight / weightSum)}</td>
              <td>
                {pct(est.annualReturn[i])}
                {run.settings.drift !== "zero" && est.zeroDrift?.[i] ? " (not used: short history)" : ""}
              </td>
              <td>{pct(est.annualVol[i])}</td>
              <td className="small">
                {est.assets?.[i] ? (
                  <>
                    <strong>{est.assets[i].basis === "stock" ? `${est.assets[i].ticker} shares` : "Token"}</strong>,{" "}
                    {isoDate(est.assets[i].start)} to {isoDate(est.assets[i].end)} ({est.assets[i].observations} daily
                    returns{est.assets[i].zeroDrift ? `; short history, ${est.assets[i].spanDays} days` : ""}). {est.assets[i].source}.{" "}
                    <span className="ink2">{est.assets[i].reason}.</span>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {picks.length > 1 ? (
        <details>
          <summary>Correlation matrix (daily log returns, on the dates each pair shares)</summary>
          <table>
            <thead>
              <tr>
                <th />
                {picks.map((p) => (
                  <th key={p.asset.id}>{p.asset.symbol}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {picks.map((p, i) => (
                <tr key={p.asset.id}>
                  <th>{p.asset.symbol}</th>
                  {est.correlation[i].map((c, j) => (
                    <td key={j}>{c.toFixed(2)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}

      <h3>Method</h3>
      <ul className="method">
        <li>
          Data:{" "}
          {run.settings.historyDays === "auto"
            ? "for each token that tracks its share price (within 2% of the share price now, and weekly moves correlating at least 0.8 over at least 12 weeks), the stock's own daily closes for up to 10 years, adjusted for splits and dividends (Yahoo Finance); for any other token, its own daily prices"
            : `each token's own daily prices, last ${run.settings.historyDays} days`}{" "}
          from{" "}
          <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
            CoinGecko
          </a>
          . For {item.name}: {est.historySummary}.
        </li>
        <li>
          Model: each asset&apos;s yearly log return and volatility come from its own history (stock trading days ×252,
          token days ×365); correlations from the dates each pair shares (pairs sharing fewer than 30 returns count as
          uncorrelated). The portfolio, rebalanced to its target weights, is lognormal with those moments, simulated in
          monthly steps over {result.paths.toLocaleString()} paths (seed {result.seed}).
        </li>
        <li>
          Monthly additions are added at each month-end and invested at the target weights, so the portfolio stays at
          those weights.
        </li>
        <li>
          Expected return:{" "}
          {run.settings.drift === "zero"
            ? "set to zero, so the expected value of each month's growth is flat and the spread comes only from volatility."
            : `each asset's historical average log return over its own history. Token histories shorter than two years get no expected growth (volatility only); a decade of stock history is still only a rough guide.`}
        </li>
        <li>
          Same random draws for every portfolio, so differences between them come from the portfolios, not luck. No
          fees, slippage, taxes or dividends. Normal returns understate extreme moves, and tokens can depart from the
          share price.
        </li>
      </ul>
      </details>
    </section>
  );
}
