"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { HistoryResponse } from "@/lib/api-types";
import { DEFAULT_SEED, estimate, PERCENTILES, simulatePlan, type Estimates, type PlanResult } from "@/lib/montecarlo";
import type { AssetsResponse, TokenizedAsset } from "@/lib/types";

import { getJson, isoDate, pct, usd } from "../format";
import { ConnectWallet } from "../wallet/ConnectWallet";
import { useWallet } from "../wallet/wallet-context";
import { AssetPicker, slotColor, type Pick } from "./AssetPicker";
import { CompareChart } from "./CompareChart";
import { FanChart, monthLabel } from "./FanChart";
import {
  DEFAULT_SETTINGS,
  HORIZON_YEARS,
  loadPlans,
  MAX_PLANS,
  newPlan,
  PATH_COUNTS,
  savePlans,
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

/** What a run depends on; when it changes, shown results are out of date. */
function signatureOf(plans: Plan[], settings: Settings): string {
  return JSON.stringify([
    settings,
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
  const settingsRef = useRef<HTMLElement>(null);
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
        if (saved) {
          setPlans(saved.plans);
          setActiveId(saved.plans[saved.active].id);
          setSettings(saved.settings);
        }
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
          const history = await getJson<HistoryResponse>(`/api/history?ids=${ids}&days=${settings.historyDays}`);
          source = history.source;
          const estimates = estimate(history.series);
          // Let the "Running…" state paint before the CPU-heavy part.
          await new Promise((r) => setTimeout(r, 0));
          const result = simulatePlan({
            estimates,
            weights: chosen.map((k) => k.weight),
            initial: p.initial,
            monthly: p.monthly,
            months: settings.years * 12,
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
          Pick up to 10 tokenised stocks and ETFs on Solana, set how much goes to each, and how much you add every
          month. Make up to {MAX_PLANS} portfolios to compare them. Saved in this browser.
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

      <section className="card card-pad" ref={settingsRef}>
        <div className="eyebrow accent">Step 2</div>
        <h2>Simulation settings</h2>
        <div className="form-grid">
          <label className="field">
            <span>Horizon</span>
            <select value={settings.years} onChange={(e) => set({ years: Number(e.target.value) })}>
              {HORIZON_YEARS.map((y) => (
                <option key={y} value={y}>
                  {y} {y === 1 ? "year" : "years"}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>History window</span>
            <select value={settings.historyDays} onChange={(e) => set({ historyDays: Number(e.target.value) === 180 ? 180 : 365 })}>
              {[180, 365].map((w) => (
                <option key={w} value={w}>
                  last {w} days
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Expected return</span>
            <select value={settings.drift} onChange={(e) => set({ drift: e.target.value === "historical" ? "historical" : "zero" })}>
              <option value="zero">zero (volatility only)</option>
              <option value="historical">historical average</option>
            </select>
          </label>
          <label className="field">
            <span>Paths per portfolio</span>
            <select value={settings.paths} onChange={(e) => set({ paths: Number(e.target.value) })}>
              {PATH_COUNTS.map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <RunBar
        plans={plans}
        runnable={runnable}
        plan={plan}
        settings={settings}
        running={running}
        state={!run ? "none" : run.signature === signature ? "fresh" : "stale"}
        onRun={runSimulation}
        onShowResults={() => resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
        onShowSettings={() => settingsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
      />
      {error ? <p role="alert">{error}</p> : null}

      <div ref={resultsRef}>
        {run ? (
          <Results
            run={run}
            stale={run.signature !== signature}
            detailId={detailId ?? run.items[0].planId}
            onDetail={setDetailId}
          />
        ) : null}
      </div>

      <section className="card card-pad">
        <div className="eyebrow accent">Step 3</div>
        <h2>Make it real</h2>
        <ConnectWallet />
        {address && plan.picks.length ? <SwapPlan address={address} items={plan.picks} /> : null}
        {!address ? (
          <p className="small">Connect a wallet to turn {plan.name}&apos;s weights into swaps you can review and sign.</p>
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
  const years = `${settings.years} ${settings.years === 1 ? "year" : "years"}`;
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
        : "Same random draws for each"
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
          {detail} · {years} ·{" "}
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
  run,
  stale,
  detailId,
  onDetail,
}: {
  run: Run;
  stale: boolean;
  detailId: string;
  onDetail: (id: string) => void;
}) {
  const item = run.items.find((i) => i.planId === detailId) ?? run.items[0];
  const { result, estimates: est, picks } = item;
  const f = result.final.percentiles;
  const years = run.settings.years;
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
          : `${result.paths.toLocaleString()} paths per portfolio, same random draws for each.`}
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
                <th>Put in</th>
                <th>Bad case · 5th</th>
                <th>Median</th>
                <th>Good case · 95th</th>
                <th>Ends above money put in</th>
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

      <div className="stat-grid">
        <div className="stat">
          <div className="l">Bad case · 5th percentile</div>
          <div className="v">{usd(f[5], 0)}</div>
        </div>
        <div className="stat">
          <div className="l">Median</div>
          <div className="v">{usd(f[50], 0)}</div>
        </div>
        <div className="stat">
          <div className="l">Good case · 95th percentile</div>
          <div className="v">{usd(f[95], 0)}</div>
        </div>
        <div className="stat">
          <div className="l">Ends above the {usd(result.final.invested, 0)} put in</div>
          <div className="v">{pct(result.final.probabilityAboveInvested, 0)}</div>
          <div className="h">of {result.paths.toLocaleString()} paths</div>
        </div>
      </div>
      <p className="small">
        <strong>This is a simulation, not a forecast or investment advice.</strong> It shows a range of outcomes if
        future returns behaved like the past {est.observations} days did. Real outcomes can fall outside every band.
        {years >= 3 && est.observations < 365
          ? ` These tokens have under a year of shared price history, which says little about the next ${years} years.`
          : ""}
      </p>
      <FanChart result={result} />
      <p>
        Median {usd(f[50], 0)} · middle half {usd(f[25], 0)} to {usd(f[75], 0)} · 90% of paths between {usd(f[5], 0)}{" "}
        and {usd(f[95], 0)} · {pct(result.final.probabilityAboveInvested, 0)} of paths end above the{" "}
        {usd(result.final.invested, 0)} put in.
      </p>

      <details>
        <summary>Table view</summary>
        <table>
          <thead>
            <tr>
              <th>When</th>
              <th>Put in</th>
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

      <h3>Parameters estimated from real prices</h3>
      <p className="small ink2">
        Portfolio as a whole: {pct(result.annualReturn)} annualised log return (historical), {pct(result.annualVol)}{" "}
        annualised volatility.
      </p>
      <table>
        <thead>
          <tr>
            <th>Asset</th>
            <th>Weight</th>
            <th>Annualised log return (historical)</th>
            <th>Annualised volatility</th>
          </tr>
        </thead>
        <tbody>
          {picks.map((p, i) => (
            <tr key={p.asset.id}>
              <td>{p.asset.symbol}</td>
              <td>{pct(p.weight / weightSum)}</td>
              <td>{pct(est.annualReturn[i])}</td>
              <td>{pct(est.annualVol[i])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {picks.length > 1 ? (
        <details>
          <summary>Correlation matrix (daily log returns)</summary>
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
          Data: daily USD prices of each token from{" "}
          <a href="https://www.coingecko.com" target="_blank" rel="noopener noreferrer">
            CoinGecko
          </a>{" "}
          ({run.source}), last {run.settings.historyDays} days requested. Window used for {item.name}:{" "}
          {isoDate(est.start)} to {isoDate(est.end)}, the days all its tokens share ({est.observations} daily returns).
          Each portfolio is fitted to its own window.
        </li>
        <li>
          Model: the portfolio&apos;s daily return is the weighted sum of its tokens&apos; real daily returns, which keeps
          their correlations. Its daily log returns are fitted to a normal distribution and aggregated to monthly steps
          over {result.paths.toLocaleString()} paths (seed {result.seed}). Annualised figures use 365 days, because the
          tokens trade every day.
        </li>
        <li>
          Monthly additions are added at each month-end and invested at the target weights, so the portfolio stays at
          those weights.
        </li>
        <li>
          Expected return:{" "}
          {run.settings.drift === "zero"
            ? "set to zero, so the expected value of each month's growth is flat and the spread comes only from volatility."
            : "the historical average log return of the window. A year or less of returns is a very noisy guide to the future."}
        </li>
        <li>
          Same random draws for every portfolio, so differences between them come from the portfolios, not luck. No
          fees, slippage, taxes or dividends. Normal returns understate extreme moves, and tokens can depart from the
          real stock price.
        </li>
      </ul>
    </section>
  );
}
