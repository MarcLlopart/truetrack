import { impliedAnnualReturn, type Estimates, type PlanResult } from "@/lib/montecarlo";

import { isoDate, usd } from "../format";
import styles from "./SimKpis.module.css";

/**
 * Headline figures that the projection header doesn't already show, all read
 * from the same horizon-cut run (no new data): chance of ending below the money
 * put in, the median path's yearly return, the portfolio volatility the model
 * used, and the typical worst fall along the way.
 */

export interface SimKpiValues {
  /** Share of paths ending at or below the money put in. */
  belowInvested: number;
  /** Money-weighted yearly return that turns the money put in into the median value; null if undefined. */
  medianAnnualReturn: number | null;
  /** Annualised volatility of the portfolio's daily returns (the model's input). */
  annualVol: number;
  /** Median over paths of the largest peak-to-trough fall (month-end). */
  medianMaxDrawdown: number;
}

export function simKpis(result: PlanResult): SimKpiValues {
  const last = result.months.length - 1;
  return {
    belowInvested: 1 - result.aboveInvested[last],
    medianAnnualReturn: impliedAnnualReturn(result, result.bands[2][last]),
    annualVol: result.annualVol,
    medianMaxDrawdown: result.medianMaxDrawdown[last],
  };
}

const signedPct = (v: number | null, digits = 1) =>
  v == null || !Number.isFinite(v) ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(digits)}%`;

export function SimKpis({ result, estimates, years }: { result: PlanResult; estimates: Estimates; years: number }) {
  const k = simKpis(result);
  const last = result.months.length - 1;
  const ret = k.medianAnnualReturn;
  return (
    <>
      <div className={styles.band} role="group" aria-label={`Key figures at ${years} ${years === 1 ? "year" : "years"}`}>
        <div className={styles.tile}>
          <div className={styles.label}>Chance of ending below what you put in</div>
          <div className={styles.value}>{Math.round(k.belowInvested * 100)}%</div>
          <div className={styles.hint}>of paths at or under {usd(result.invested[last], 0)}</div>
        </div>
        <div className={styles.tile}>
          <div className={styles.label}>Median return per year</div>
          <div className={styles.value} style={{ color: ret == null ? undefined : ret >= 0 ? "var(--up)" : "var(--down)" }}>
            {signedPct(ret)}
          </div>
          <div className={styles.hint}>what turns your money put in into the median value</div>
        </div>
        <div className={styles.tile}>
          <div className={styles.label}>Volatility per year</div>
          <div className={styles.value}>{(k.annualVol * 100).toFixed(1)}%</div>
          <div className={styles.hint}>of the portfolio, as the model uses it</div>
        </div>
        <div className={styles.tile}>
          <div className={styles.label}>Typical worst drop</div>
          <div className={styles.value} style={{ color: k.medianMaxDrawdown > 0 ? "var(--down)" : undefined }}>
            {signedPct(-k.medianMaxDrawdown, 0)}
          </div>
          <div className={styles.hint}>median of each path&apos;s largest fall, month-end</div>
        </div>
      </div>
      <p className={styles.foot}>
        {result.paths.toLocaleString()} paths ·{" "}
        {/* Per-asset sources when the model fitted on real stock history; else the shared token window. */}
        {estimates.historySummary ??
          `price history ${isoDate(estimates.start)} to ${isoDate(estimates.end)} (${estimates.observations} days)`}{" "}
        · <strong>Simulation, not a forecast. Not investment advice.</strong>
      </p>
    </>
  );
}

/** The same figures as table cells, for the Compare table (one row per portfolio). */
export function CompareKpiCells({ result }: { result: PlanResult }) {
  const k = simKpis(result);
  return (
    <>
      <td className="num">{signedPct(k.medianAnnualReturn)}</td>
      <td className="num">{(k.annualVol * 100).toFixed(1)}%</td>
      <td className="num">{signedPct(-k.medianMaxDrawdown, 0)}</td>
    </>
  );
}
