import { DASH, signedPct, utcTime } from "./fmt";
import { REAL_SOURCES_ALL, realPriceCredit } from "./attribution";

/**
 * "Token vs share price" tiers for the gap between a token and its real stock:
 * under 0.5% tracking, 0.5–2% watch, over 2% off. Tokens priced on a different
 * basis from one share (the data layer's `basisDiffers`, via compareToReal)
 * never get a gap number: they show "price basis differs".
 */
export type GapTier = "good" | "watch" | "off";

export function gapTier(gapPct: number | null | undefined): GapTier | null {
  if (gapPct == null || !Number.isFinite(gapPct)) return null;
  const a = Math.abs(gapPct);
  if (a < 0.5) return "good";
  if (a < 2) return "watch";
  return "off";
}

const TIER_WORD: Record<GapTier, string> = { good: "Tracking", watch: "Watch", off: "Off" };

export function GapBadge({
  gapPct,
  basisDiffers = false,
  volume24h,
  missing = "No share price",
}: {
  gapPct: number | null | undefined;
  basisDiffers?: boolean;
  volume24h?: number | null;
  missing?: string;
}) {
  if (basisDiffers) {
    return (
      <span className="badge" title="One token and one share aren’t directly comparable, so we can’t calculate a price gap.">
        ⚠ Price basis differs
      </span>
    );
  }
  const tier = gapTier(gapPct);
  if (!tier) return <span className="badge">{missing}</span>;
  if (volume24h === 0) {
    return (
      <span className="badge" title="No trading volume reported in 24 hours. The last token price may be out of date.">
        $0 vol · {signedPct(gapPct)}
      </span>
    );
  }
  return (
    <span className={`badge ${tier}`}>
      {tier === "good" ? "✓" : "!"} {TIER_WORD[tier]} · {signedPct(gapPct)}
    </span>
  );
}

/** 24h-style change with arrow, sign and colour. `chip` adds a tinted background. */
export function Change({ pct, chip = false }: { pct: number | null | undefined; chip?: boolean }) {
  if (pct == null || !Number.isFinite(pct)) return <span className="chg flat">{DASH}</span>;
  const dir = pct >= 0 ? "up" : "down";
  return (
    <span className={`chg ${dir}${chip ? " chip" : ""}`}>
      {pct >= 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(2)}%
    </span>
  );
}

export const COINGECKO_URL = "https://www.coingecko.com";

/** The source line that sits under every block of market data. */
/** Real-price providers, in the order the data layer tries them. */
export const REAL_SOURCES_DEFAULT = REAL_SOURCES_ALL;

/**
 * `real`: true credits both real-price providers; a string names the ones
 * actually used (e.g. "Alpaca (IEX)").
 */
export function SourceLine({ at, real = false, extra }: { at?: string; real?: boolean | string; extra?: string }) {
  return (
    <div className="src">
      <span className="live" aria-hidden />
      {at ? <span>As of {utcTime(at)} ·</span> : null}
      <span>
        Data provided by{" "}
        <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">
          CoinGecko
        </a>
      </span>
      {real ? <span>· {realPriceCredit(typeof real === "string" ? real : REAL_SOURCES_DEFAULT)}</span> : null}
      {extra ? <span>· {extra}</span> : null}
    </div>
  );
}

export const SESSION_LABEL: Record<string, string> = {
  pre: "pre-market",
  regular: "market hours",
  post: "after hours",
  closed: "market closed",
};
