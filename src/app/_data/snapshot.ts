import "server-only";

import { cached } from "@/lib/cache";

import { getSolanaTokenizedAssets } from "@/lib/coingecko";
import { compareToReal, getReferencePrices, type ReferencePrice } from "@/lib/reference";
import type { TokenizedAsset } from "@/lib/types";

import { displayName } from "@/components/ui/fmt";
import { gapTier } from "@/components/ui/truth";

/**
 * One market snapshot for the UI: every tokenised stock/ETF on Solana
 * (CoinGecko) joined with the real price of its underlying (Alpaca IEX, Yahoo
 * Finance as fallback), grouped by underlying stock. Real prices are optional: if they fail the
 * gap is null and the UI says so, it never guesses.
 */

export const LIQUID_USD = 1_000_000;

export type RealQuote = {
  price: number;
  session: ReferencePrice["session"];
  asOf: string;
  /**
   * The real stock's move behind `price`, percent (reference.ts changeSinceLastClosePct):
   * against the previous close in the regular session, against the latest close in
   * pre-market / after hours. Null when no close is available to compare with.
   */
  changePct: number | null;
  /** Who supplied `price`. */
  source: ReferencePrice["source"];
  /** Who supplied the close behind `changePct`. */
  closeSource: ReferencePrice["closeSource"];
};

export type Row = {
  id: string;
  symbol: string;
  name: string;
  /** Underlying name without the issuer wrapper ("NVIDIA xStock" -> "NVIDIA"). */
  display: string;
  issuer: string | null;
  kind: TokenizedAsset["kind"];
  rwaId: string | null;
  ticker: string | null;
  privateCompany: boolean;
  mint: string;
  /** CoinGecko logo URL. */
  image: string | null;
  price: number | null;
  change24h: number | null;
  volume24h: number | null;
  marketCap: number | null;
  real: RealQuote | null;
  /** (token - real) / real, percent; null without a real price or when the basis differs. */
  gapPct: number | null;
  /** Token priced on a different basis from one share (data layer flag or compareToReal). No gap is shown. */
  basisDiffers: boolean;
  /** Token price / real price when the basis differs, else the data layer's ratio to the RWA price. */
  basisRatio: number | null;
};

export type Group = {
  key: string;
  name: string;
  ticker: string | null;
  lead: Row;
  tokens: Row[];
  volume: number;
};

export type Snapshot = {
  fetchedAt: string;
  realAvailable: boolean;
  /** Real-price providers actually used in this snapshot, e.g. "Alpaca (IEX), Yahoo Finance". */
  realSources: string | null;
  rows: Row[];
  groups: Group[];
  counts: { stock: number; etf: number; total: number };
  up: number;
  down: number;
  volume: number;
  marketCap: number;
  tracking: { n: number; good: number; watch: number; off: number; basis: number };
};

export { displayName };

/** Short form for headlines and tight rows. */
export function shortName(name: string): string {
  return name.length > 22 ? name.split(" ").slice(0, 2).join(" ").replace(/ &$/, "") : name;
}

/**
 * Cached as a whole: a cold CoinGecko + real-price build can take minutes, so after
 * 5 minutes visitors still get the last snapshot (labelled with its real
 * `fetchedAt`) while a fresh one is built in the background. Gone after 1 hour.
 */
async function getSnapshotUncached(): Promise<Snapshot> {

  const assets = await getSolanaTokenizedAssets();
  const fetchedAt = new Date().toISOString();

  const tickers = [...new Set(assets.filter((a) => a.ticker && !a.privateCompany).map((a) => a.ticker!.toUpperCase()))];
  let refs = new Map<string, ReferencePrice>();
  let realAvailable = true;
  try {
    refs = await getReferencePrices(tickers);
  } catch (error) {
    realAvailable = false;
    console.error("Real prices unavailable:", error instanceof Error ? error.message : error);
  }

  const rows: Row[] = assets.map((a) => {
    const ref = a.ticker && !a.privateCompany ? refs.get(a.ticker.toUpperCase()) : undefined;
    const real: RealQuote | null = ref
      ? {
          price: ref.price,
          session: ref.session,
          asOf: ref.asOf,
          changePct: ref.changeSinceLastClosePct ?? null,
          source: ref.source,
          closeSource: ref.closeSource,
        }
      : null;
    return {
      id: a.id,
      symbol: a.symbol,
      name: a.name,
      display: displayName(a.name),
      issuer: a.issuer,
      kind: a.kind,
      rwaId: a.rwaId,
      ticker: a.ticker,
      privateCompany: a.privateCompany,
      mint: a.mint,
      image: a.image,
      price: a.price,
      change24h: a.change24h,
      volume24h: a.volume24h,
      marketCap: a.marketCap,
      real,
      ...(() => {
        const cmp = real ? compareToReal(a.price, real.price, { basisDiffers: a.basisDiffers }) : null;
        return {
          gapPct: cmp?.status === "gap" ? cmp.gapPct : null,
          basisDiffers: a.basisDiffers || cmp?.status === "basis-differs",
          basisRatio: cmp?.status === "basis-differs" ? cmp.ratio : a.basisRatio,
        };
      })(),
    };
  });

  const byKey = new Map<string, Row[]>();
  for (const r of rows) {
    if (r.price == null) continue;
    const k = r.rwaId ?? r.id;
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }
  const groups: Group[] = [...byKey.entries()].map(([key, tokens]) => {
    tokens.sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0));
    const lead = tokens[0];
    const name = tokens.map((t) => t.display).sort((a, b) => a.length - b.length)[0];
    return { key, name, ticker: lead.ticker, lead, tokens, volume: tokens.reduce((s, t) => s + (t.volume24h ?? 0), 0) };
  });

  const liquidWithReal = rows.filter(
    (r) => (r.volume24h ?? 0) >= LIQUID_USD && r.real != null && (r.gapPct != null || r.basisDiffers),
  );
  const tiers = liquidWithReal.map((r) => (r.basisDiffers ? "basis" : gapTier(r.gapPct)));

  return {
    fetchedAt,
    realAvailable,
    realSources: (() => {
      const used = new Set<string>();
      for (const r of rows) {
        if (r.real) used.add(r.real.source);
        if (r.real?.closeSource) used.add(r.real.closeSource);
      }
      return used.size ? [...used].sort().join(", ") : null;
    })(),
    rows,
    groups,
    counts: {
      stock: assets.filter((a) => a.kind === "stock").length,
      etf: assets.filter((a) => a.kind === "etf").length,
      total: assets.length,
    },
    up: rows.filter((r) => (r.change24h ?? 0) > 0).length,
    down: rows.filter((r) => (r.change24h ?? 0) < 0).length,
    volume: rows.reduce((s, r) => s + (r.volume24h ?? 0), 0),
    marketCap: rows.reduce((s, r) => s + (r.marketCap ?? 0), 0),
    tracking: {
      n: liquidWithReal.length,
      good: tiers.filter((t) => t === "good").length,
      watch: tiers.filter((t) => t === "watch").length,
      off: tiers.filter((t) => t === "off").length,
      basis: tiers.filter((t) => t === "basis").length,
    },
  };
}

/** Liquid groups, ranked for "What moved". */
export function movers(s: Snapshot, n = 8) {
  const liquid = s.groups.filter((g) => g.volume >= LIQUID_USD && g.lead.change24h != null);
  return {
    gainers: [...liquid].sort((a, b) => b.lead.change24h! - a.lead.change24h!).slice(0, n),
    losers: [...liquid].sort((a, b) => a.lead.change24h! - b.lead.change24h!).slice(0, n),
    traded: [...liquid].sort((a, b) => b.volume - a.volume).slice(0, n),
    liquidCount: liquid.length,
  };
}

/** Liquid tokens furthest from their real price (tokens on a different basis have no gap and are left out). */
export function furthestFromReal(s: Snapshot, n = 5): Row[] {
  return s.rows
    .filter((r) => (r.volume24h ?? 0) >= LIQUID_USD && r.gapPct != null && !r.basisDiffers)
    .sort((a, b) => Math.abs(b.gapPct!) - Math.abs(a.gapPct!))
    .slice(0, n);
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
export const getSnapshot = cached(getSnapshotUncached, "getSnapshot", 300);
