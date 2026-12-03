/** Display formatting for the Clear UI. Missing values always render as "$—" / "—", never 0. */

export const DASH = "—";

export function usd(v: number | null | undefined, digits?: number): string {
  if (v == null || !Number.isFinite(v)) return `$${DASH}`;
  const d = digits ?? (Math.abs(v) >= 1 ? 2 : 4);
  return "$" + v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function usdCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return `$${DASH}`;
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `$${(v / 1e3).toFixed(1)}k`;
  return `$${v.toFixed(0)}`;
}

/** Signed percent from a percent value (e.g. 1.5 -> "+1.50%"), with a real minus sign. */
export function signedPct(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return DASH;
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}%`;
}

export const int = (v: number) => v.toLocaleString("en-US");

/** "10:34 UTC" */
export function utcTime(iso: string | number | Date): string {
  return new Date(iso).toISOString().slice(11, 16) + " UTC";
}

/** "2 Dec, 10:34 UTC" */
export function utcDateTime(iso: string | number | Date): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${d.toLocaleString("en-US", { month: "short", timeZone: "UTC" })}, ${utcTime(d)}`;
}

/** Initials for an avatar from a ticker or token symbol (NVDAX -> NVDA, TSLAON -> TSLA). */
export function initials(symbolOrTicker: string): string {
  return symbolOrTicker.replace(/(X|ON)$/, "").replace(/[.-]/g, "").slice(0, 4).toUpperCase();
}

/** Issuer names shortened for tight rows. */
export function shortIssuer(issuer: string | null | undefined): string {
  if (!issuer) return "Unknown issuer";
  return issuer.replace(/ Finance$/, "").replace(/ Securities$/, "").replace(/ Ecosystem$/i, "");
}

/** Underlying name without the issuer wrapper ("NVIDIA xStock" -> "NVIDIA"). */
export function displayName(name: string): string {
  return name
    .replace(/\s*\((Ondo|Backpack|Securitize|Dinari|Remora|Robinhood)[^)]*\)\s*/i, "")
    .replace(/\s*xStocks?$/i, "")
    .replace(/\s*Tokeni[sz]ed.*$/i, "")
    .replace(/\s+(Common Stock|Corp\.?|Inc\.?)$/gi, "")
    .replace(/\s+(Common Stock|Corp\.?|Inc\.?)$/gi, "")
    .replace(/[\s,]+$/, "")
    .trim();
}
