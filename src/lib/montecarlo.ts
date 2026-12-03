/**
 * Monte Carlo simulation of a portfolio of tokenised assets with monthly additions.
 *
 * Method (after the Stock-Portfolio-Analysis engine): the portfolio's daily
 * return is the weighted sum of its assets' real daily returns, so the
 * historical correlations are kept. Its log returns are fitted to a lognormal
 * model and aggregated exactly to monthly steps. Contributions arrive at each
 * month-end. Every portfolio uses the same seed (common random numbers), so
 * differences between compared portfolios come from the portfolios, not from
 * luck. Memory is O(paths + months). No fees, taxes or slippage.
 * Pure functions, safe in the browser.
 */

export interface PriceSeries {
  id: string;
  /** Daily closes; `t` is UTC midnight in ms. */
  points: { t: number; price: number }[];
}

export interface Estimates {
  ids: string[];
  /** Window used: first and last common day (ms), and number of daily returns. */
  start: number;
  end: number;
  observations: number;
  /** Mean daily log return per asset. */
  meanDaily: number[];
  /** Daily log-return covariance matrix. */
  covDaily: number[][];
  /** Annualised (x365, the tokens trade every day) mean log return and volatility. */
  annualReturn: number[];
  annualVol: number[];
  correlation: number[][];
  /** Daily log returns per asset over the common window, aligned by day. */
  returns: number[][];
}

const DAYS_PER_YEAR = 365;
const DAYS_PER_MONTH = DAYS_PER_YEAR / 12;
const MIN_OBSERVATIONS = 60;

/** Estimate return parameters from the days all series share. */
export function estimate(series: PriceSeries[]): Estimates {
  if (series.length === 0) throw new Error("No assets selected.");
  const maps = series.map((s) => new Map(s.points.map((p) => [p.t, p.price])));
  const common = [...maps[0].keys()].filter((t) => maps.every((m) => m.has(t))).sort((a, b) => a - b);
  // Only consecutive days count as one-day returns.
  const returns: number[][] = series.map(() => []);
  for (let k = 1; k < common.length; k++) {
    if (common[k] - common[k - 1] !== 86_400_000) continue;
    maps.forEach((m, i) => returns[i].push(Math.log(m.get(common[k])! / m.get(common[k - 1])!)));
  }
  const n = returns[0].length;
  if (n < MIN_OBSERVATIONS) {
    throw new Error(
      `Only ${n} common daily returns; at least ${MIN_OBSERVATIONS} are needed. Pick assets with a longer shared history.`,
    );
  }
  const mean = returns.map((r) => r.reduce((a, b) => a + b, 0) / n);
  const cov = returns.map((ri, i) =>
    returns.map((rj, j) => {
      let s = 0;
      for (let k = 0; k < n; k++) s += (ri[k] - mean[i]) * (rj[k] - mean[j]);
      return s / (n - 1);
    }),
  );
  const vol = cov.map((row, i) => Math.sqrt(row[i]));
  const correlation = cov.map((row, i) => row.map((c, j) => (vol[i] && vol[j] ? c / (vol[i] * vol[j]) : i === j ? 1 : 0)));
  return {
    ids: series.map((s) => s.id),
    start: common[0],
    end: common[common.length - 1],
    observations: n,
    meanDaily: mean,
    covDaily: cov,
    annualReturn: mean.map((m) => m * DAYS_PER_YEAR),
    annualVol: vol.map((v) => v * Math.sqrt(DAYS_PER_YEAR)),
    correlation,
    returns,
  };
}

/** Small seeded PRNG (mulberry32) so a run can be reproduced. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal draws (Box–Muller), using both values of each pair. */
function normals(rand: () => number) {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const z = spare;
      spare = null;
      return z;
    }
    let u = 0;
    while (u === 0) u = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    const angle = 2 * Math.PI * rand();
    spare = r * Math.sin(angle);
    return r * Math.cos(angle);
  };
}

export type DriftMode = "historical" | "zero";

export interface PlanInput {
  estimates: Estimates;
  /** Weights in the same order as estimates.ids; normalised internally. */
  weights: number[];
  initial: number;
  /** Added at each month-end. */
  monthly: number;
  months: number;
  paths: number;
  drift: DriftMode;
  seed?: number;
}

export const PERCENTILES = [5, 25, 50, 75, 95] as const;
export type Percentile = (typeof PERCENTILES)[number];

export interface PlanResult {
  /** Month offsets 0..months. */
  months: number[];
  /** bands[p][k] = percentile PERCENTILES[p] of portfolio value at months[k]. */
  bands: number[][];
  /** Money put in by months[k]: initial + monthly × k. */
  invested: number[];
  /** Share of paths above the money put in, at each months[k]. */
  aboveInvested: number[];
  /**
   * Median over paths of the worst peak-to-trough fall so far, at each months[k]
   * (0.25 = a 25% fall). Measured on month-end values of the portfolio's growth
   * alone, so monthly additions don't hide falls; drops within a month are not seen.
   */
  medianMaxDrawdown: number[];
  final: {
    percentiles: Record<Percentile, number>;
    mean: number;
    invested: number;
    /** Share of paths that end above the money put in. */
    probabilityAboveInvested: number;
  };
  /** The fitted portfolio model: annualised mean log return and volatility. */
  annualReturn: number;
  annualVol: number;
  paths: number;
  seed: number;
}

/** k-th smallest value (0-based), partially reordering `a` in place (Hoare quickselect). */
function select(a: Float64Array, k: number): number {
  let lo = 0;
  let hi = a.length - 1;
  while (lo < hi) {
    const pivot = a[(lo + hi) >> 1];
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) {
        const t = a[i];
        a[i] = a[j];
        a[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else return a[k];
  }
  return a[k];
}

/** Median, interpolated like percentile(…, 50); reorders `a`. */
function median(a: Float64Array): number {
  const idx = (a.length - 1) / 2;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const vLo = select(a, lo);
  if (hi === lo) return vLo;
  // After selecting `lo`, everything above index lo is >= vLo: the next order statistic is their minimum.
  let vHi = Infinity;
  for (let i = lo + 1; i < a.length; i++) if (a[i] < vHi) vHi = a[i];
  return vLo + (vHi - vLo) * (idx - lo);
}

export const DEFAULT_SEED = 20261202;

function percentile(sorted: Float64Array, p: number): number {
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function simulatePlan(input: PlanInput): PlanResult {
  const { estimates, initial, monthly, months, paths, drift } = input;
  const seed = input.seed ?? DEFAULT_SEED;
  if (!(initial >= 0) || !(monthly >= 0) || initial + monthly <= 0) {
    throw new Error("Add a starting amount or a monthly addition.");
  }
  const total = input.weights.reduce((a, b) => a + b, 0);
  if (!(total > 0)) throw new Error("Weights must add up to more than zero.");
  const weights = input.weights.map((w) => w / total);

  // Portfolio daily return = weighted asset returns (rebalanced to target weights).
  const n = estimates.observations;
  const logs = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let r = 0;
    for (let i = 0; i < weights.length; i++) r += weights[i] * Math.expm1(estimates.returns[i][k]);
    if (!(r > -1)) throw new Error("A daily portfolio return of -100% or worse cannot be modelled.");
    logs[k] = Math.log1p(r);
  }
  let mean = 0;
  for (const l of logs) mean += l;
  mean /= n;
  let ss = 0;
  for (const l of logs) ss += (l - mean) ** 2;
  const sd = Math.sqrt(ss / (n - 1));

  // Independent normal daily log returns sum exactly to a normal monthly step.
  const sigma = sd * Math.sqrt(DAYS_PER_MONTH);
  // "zero": -σ²/2 so the expected value of each month's growth factor is 1.
  const mu = drift === "historical" ? mean * DAYS_PER_MONTH : -(sigma * sigma) / 2;

  const z = normals(rng(seed));
  const values = new Float64Array(paths).fill(initial);
  // Growth index per path (no contributions), its running peak and the worst fall so far.
  const growth = new Float64Array(paths).fill(1);
  const peak = new Float64Array(paths).fill(1);
  const maxDd = new Float64Array(paths);
  const ddSorted = new Float64Array(paths);
  const medianMaxDrawdown = [0];
  const sorted = new Float64Array(paths);
  const monthIdx = [0];
  const bands = PERCENTILES.map(() => [initial]);
  const invested = [initial];
  const aboveInvested = [0];
  for (let m = 1; m <= months; m++) {
    for (let p = 0; p < paths; p++) {
      const g = Math.exp(mu + sigma * z());
      values[p] = values[p] * g + monthly;
      growth[p] *= g;
      if (growth[p] > peak[p]) peak[p] = growth[p];
      const dd = 1 - growth[p] / peak[p];
      if (dd > maxDd[p]) maxDd[p] = dd;
    }
    // Median without a full sort: quickselect is O(paths) per month.
    ddSorted.set(maxDd);
    medianMaxDrawdown.push(median(ddSorted));
    sorted.set(values);
    sorted.sort();
    PERCENTILES.forEach((pc, j) => bands[j].push(percentile(sorted, pc)));
    monthIdx.push(m);
    const put = initial + monthly * m;
    invested.push(put);
    // Paths above `put`: everything after the last sorted value ≤ put (binary search).
    let lo = 0;
    let hi = paths;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] <= put) lo = mid + 1;
      else hi = mid;
    }
    aboveInvested.push((paths - lo) / paths);
  }
  if (!sorted.every(Number.isFinite)) throw new Error("The model overflowed: shorten the horizon or change the assets.");

  const put = invested[invested.length - 1];
  let above = 0;
  let sum = 0;
  for (const v of values) {
    if (v > put) above++;
    sum += v;
  }
  return {
    months: monthIdx,
    bands,
    invested,
    aboveInvested,
    medianMaxDrawdown,
    final: {
      percentiles: Object.fromEntries(PERCENTILES.map((pc, j) => [pc, bands[j][months]])) as Record<Percentile, number>,
      mean: sum / paths,
      invested: put,
      probabilityAboveInvested: above / paths,
    },
    annualReturn: mean * DAYS_PER_YEAR,
    annualVol: sd * Math.sqrt(DAYS_PER_YEAR),
    paths,
    seed,
  };
}

/**
 * The same run seen at an earlier horizon: everything up to `months`. Paths are
 * simulated month by month, so the first m months of a long run are exactly a
 * run of m months (same seed); only the mean is not kept per month.
 */
export function atHorizon(result: PlanResult, months: number): PlanResult {
  const last = result.months[result.months.length - 1];
  if (months >= last) return result;
  const n = months + 1;
  const bands = result.bands.map((b) => b.slice(0, n));
  return {
    ...result,
    months: result.months.slice(0, n),
    bands,
    invested: result.invested.slice(0, n),
    aboveInvested: result.aboveInvested.slice(0, n),
    medianMaxDrawdown: result.medianMaxDrawdown.slice(0, n),
    final: {
      percentiles: Object.fromEntries(PERCENTILES.map((pc, j) => [pc, bands[j][months]])) as Record<Percentile, number>,
      mean: NaN,
      invested: result.invested[months],
      probabilityAboveInvested: result.aboveInvested[months],
    },
  };
}

/**
 * The yearly return that turns the money put in into `value` by the end of the
 * result: initial at month 0, `monthly` at each month-end (as simulated). A
 * money-weighted rate, solved by bisection; null when it can't be defined.
 */
export function impliedAnnualReturn(result: PlanResult, value: number): number | null {
  const M = result.months[result.months.length - 1];
  const initial = result.invested[0];
  const monthly = M > 0 ? result.invested[1] - result.invested[0] : 0;
  if (M <= 0 || !(value > 0) || !(initial + monthly > 0)) return null;
  const fv = (r: number) => {
    const g = 1 + r;
    let total = initial * g ** M;
    for (let k = 1; k <= M; k++) total += monthly * g ** (M - k);
    return total;
  };
  let lo = -0.99;
  let hi = 1;
  if (fv(lo) > value || fv(hi) < value) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (fv(mid) < value) lo = mid;
    else hi = mid;
  }
  return (1 + (lo + hi) / 2) ** 12 - 1;
}
