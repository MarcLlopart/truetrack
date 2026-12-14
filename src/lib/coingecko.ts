import "server-only";

import { cached } from "@/lib/cache";

import { basisDiffers, mapToReference, referenceForRwa, type ReferenceMapping } from "./reference";
import { getSolanaRwaIndex, type SolanaRwaIndex } from "./rwa-index";
import type { CandleHistory, DailyPrice, TokenCandle, Venue } from "./api-types";
import type { AssetKind, TokenizedAsset } from "./types";

/**
 * Server-only Coingecko client. Uses the pro API with COINGECKO_API_KEY when it
 * is set, otherwise the public API (low rate limits). Never import this from
 * client components: the key must stay on the server.
 */

const PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const PUBLIC_BASE = "https://api.coingecko.com/api/v3";

/** Market data is cached for about 5 minutes. */
const MARKETS_CACHE = { stale: 300, revalidate: 300, expire: 3600 };
/** The coin list (platform addresses) changes rarely. */
const COIN_LIST_CACHE = { stale: 300, revalidate: 3600, expire: 86400 };

/** RWA detail (its tokens, mints and issuers) changes rarely. */
const RWA_DETAIL_CACHE = { stale: 3600, revalidate: 86400, expire: 7 * 86400 };
/** Hourly charts gain one point an hour. */
const CHART_CACHE = { stale: 600, revalidate: 900, expire: 3600 };

const PER_PAGE = 250;
const MAX_PAGES = 20;
const MAX_RETRIES = 5;
/** Minimum gap between calls to the public API, which allows only a few calls a minute. */
const PUBLIC_MIN_INTERVAL_MS = 4000;
/** Minimum gap between calls with a key: the Analyst plan allows 500 calls a minute. */
const PRO_MIN_INTERVAL_MS = 130;

export const COINGECKO_ATTRIBUTION = "Data provided by CoinGecko (https://www.coingecko.com)";

export const CATEGORIES: Record<AssetKind, string> = {
  stock: "tokenized-stock",
  etf: "tokenized-exchange-traded-funds-etfs",
};

export class CoingeckoError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "CoingeckoError";
  }
}

function apiKey(): string | undefined {
  const key = process.env.COINGECKO_API_KEY?.trim();
  return key ? key : undefined;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let nextSlot = 0;
/** Space out API calls (across concurrent requests in this process) to stay under the rate limit. */
async function throttle(minIntervalMs: number) {
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  nextSlot = slot + minIntervalMs;
  if (slot > now) await sleep(slot - now);
}

/** GET a Coingecko endpoint, retrying on rate limits and server errors. */
async function cgFetch<T>(path: string, params: Record<string, string | number | boolean> = {}): Promise<T> {
  const key = apiKey();
  const url = new URL(`${key ? PRO_BASE : PUBLIC_BASE}${path}`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, String(value));

  const headers: Record<string, string> = { accept: "application/json" };
  if (key) headers["x-cg-pro-api-key"] = key;

  for (let attempt = 0; ; attempt++) {
    await throttle(key ? PRO_MIN_INTERVAL_MS : PUBLIC_MIN_INTERVAL_MS);
    const res = await fetch(url, { headers, cache: "no-store" });
    if (res.ok) return (await res.json()) as T;

    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_RETRIES) {
      throw new CoingeckoError(`Coingecko ${path} failed with HTTP ${res.status}`, res.status);
    }
    const retryAfter = Number(res.headers.get("retry-after"));
    // 10s, 20s, 40s, 60s, 60s: the public API's rate-limit window is about a minute.
    const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2 ** attempt * 10_000;
    await sleep(Math.min(wait, 60_000));
  }
}

interface CoinListEntry {
  id: string;
  symbol: string;
  name: string;
  platforms?: Record<string, string | null>;
}

export interface CoinMarket {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  last_updated: string | null;
}

/** Map of Coingecko coin id to Solana mint address, for every coin listed on Solana. */
async function getSolanaMintsUncached(): Promise<Record<string, string>> {

  const coins = await cgFetch<CoinListEntry[]>("/coins/list", { include_platform: true });
  const mints: Record<string, string> = {};
  for (const coin of coins) {
    const mint = coin.platforms?.solana?.trim();
    if (mint) mints[coin.id] = mint;
  }
  return mints;
}

/**
 * One page of /coins/markets (USD) for a category. Cached per page so a failed
 * request mid-pagination doesn't throw away the pages already fetched.
 */
async function getCategoryMarketsPageUncached(category: string, page: number): Promise<CoinMarket[]> {

  return cgFetch<CoinMarket[]>("/coins/markets", {
    vs_currency: "usd",
    category,
    order: "market_cap_desc",
    per_page: PER_PAGE,
    page,
    price_change_percentage: "24h",
  });
}

/** All /coins/markets rows (USD) for one Coingecko category, following pagination. */
export async function getCategoryMarkets(category: string): Promise<CoinMarket[]> {
  const rows: CoinMarket[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await getCategoryMarketsPage(category, page);
    rows.push(...batch);
    if (batch.length < PER_PAGE) break;
  }
  return rows;
}

/** Best-effort issuer from Coingecko's naming, e.g. "Tesla (Backpack Securities)" or "Apple xStock". */
export function issuerFromName(name: string): string | null {
  if (/\bxStock$/i.test(name.trim())) return "xStocks";
  const paren = name.match(/\(([^()]+)\)\s*$/)?.[1];
  if (!paren) return null;
  const issuer = paren
    .replace(/\b(tokenized|tokenised)\b/gi, "")
    .replace(/\b(stocks?|etfs?|securities)\s*$/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return issuer || null;
}

// ---------------------------------------------------------------------------
// RWA endpoints
// ---------------------------------------------------------------------------

/** Tokenised market data Coingecko aggregates across all tokens of one RWA. */
export interface RwaTokenizedMarketData {
  current_price: number | null;
  market_cap: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  last_updated: string | null;
}

/** One row of /rwas/markets. */
export interface RwaMarket {
  id: string;
  /** Ticker of the underlying, lower case (e.g. "tsla", "brk.b", "700.hk"). */
  symbol: string;
  name: string;
  asset_type: string;
  image: string | null;
  tokenized_market_data: RwaTokenizedMarketData | null;
}

/** A token of an RWA, as listed by /rwas/{id}?tokens=true. */
export interface RwaToken {
  /** Coingecko coin id of the token. */
  id: string;
  symbol: string;
  name: string;
  /** Contract address per chain; `solana` is the SPL mint. */
  platforms: Record<string, string | null>;
  issuer_details: { id: string; name: string } | null;
}

export interface RwaDetail {
  id: string;
  symbol: string;
  name: string;
  asset_type: string;
  tokens: RwaToken[];
}

/** One page of /rwas/markets for an asset type. */
async function getRwaMarketsPageUncached(assetType: AssetKind, page: number): Promise<RwaMarket[]> {

  return cgFetch<RwaMarket[]>("/rwas/markets", {
    vs_currency: "usd",
    asset_type: assetType,
    per_page: PER_PAGE,
    page,
  });
}

/** Every stock or ETF RWA Coingecko tracks, with aggregated tokenised market data. */
export async function getRwaMarkets(assetType: AssetKind): Promise<RwaMarket[]> {
  const rows: RwaMarket[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const batch = await getRwaMarketsPage(assetType, page);
    rows.push(...batch);
    if (batch.length < PER_PAGE) break;
  }
  return rows;
}

/**
 * Run a Coingecko call, turning HTTP 404 into null. Returning null (not
 * throwing) lets the cache keep "not found" answers too: errors are never cached.
 */
async function orNotFound<T>(call: Promise<T>): Promise<T | null> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof CoingeckoError && error.status === 404) return null;
    throw error;
  }
}

/** One RWA with its tokens (mints per chain, issuer); null when Coingecko has no such RWA. */
async function getRwaUncached(id: string): Promise<RwaDetail | null> {

  const detail = await orNotFound(cgFetch<RwaDetail>(`/rwas/${encodeURIComponent(id)}`, { tokens: true }));
  if (!detail) return null;
  return {
    id: detail.id,
    symbol: detail.symbol,
    name: detail.name,
    asset_type: detail.asset_type,
    tokens: (detail.tokens ?? []).map((t) => ({
      id: t.id,
      symbol: t.symbol,
      name: t.name,
      platforms: t.platforms ?? {},
      issuer_details: t.issuer_details ?? null,
    })),
  };
}

export interface RwaChart {
  /** [unix ms, USD] pairs. */
  prices: [number, number][];
  marketCaps: [number, number][];
  volumes: [number, number][];
}

/**
 * Tokenised price history for an RWA (aggregated over its tokens, not the
 * underlying's spot price). `interval: "hourly"` works for up to 100 days;
 * stock and ETF history starts on 1 July 2025. Null when Coingecko has no such RWA.
 */
async function getRwaChartUncached(id: string, days: number, interval?: "hourly" | "daily"): Promise<RwaChart | null> {

  const raw = await orNotFound(cgFetch<{
    tokenized_prices?: [number, number][];
    tokenized_market_caps?: [number, number][];
    tokenized_total_volumes?: [number, number][];
  }>(`/rwas/${encodeURIComponent(id)}/market_chart`, {
    vs_currency: "usd",
    days,
    ...(interval ? { interval } : {}),
  }));
  if (!raw) return null;
  return {
    prices: raw.tokenized_prices ?? [],
    marketCaps: raw.tokenized_market_caps ?? [],
    volumes: raw.tokenized_total_volumes ?? [],
  };
}

export type { SolanaRwaToken } from "./rwa-index";

/**
 * Every Solana token of every stock and ETF RWA, without waiting: the live
 * index once this server has built it in the background, else the dated
 * snapshot shipped in src/data (see rwa-index.ts).
 */
export async function getSolanaRwaTokens(): Promise<SolanaRwaIndex> {
  return getSolanaRwaIndex(cgFetch);
}

/** /coins/markets (USD) for up to 250 coin ids. */
async function getCoinMarketsByIdsUncached(ids: string[]): Promise<CoinMarket[]> {

  return cgFetch<CoinMarket[]>("/coins/markets", {
    vs_currency: "usd",
    ids: ids.join(","),
    per_page: PER_PAGE,
    price_change_percentage: "24h",
  });
}

async function getCoinMarkets(ids: string[]): Promise<Map<string, CoinMarket>> {
  const sorted = [...new Set(ids)].sort(); // stable batches -> stable cache keys
  const rows = new Map<string, CoinMarket>();
  const batches: string[][] = [];
  for (let i = 0; i < sorted.length; i += PER_PAGE) batches.push(sorted.slice(i, i + PER_PAGE));
  for (const batch of await Promise.all(batches.map(getCoinMarketsByIds))) {
    for (const row of batch) rows.set(row.id, row);
  }
  return rows;
}

function toAsset(
  row: CoinMarket,
  base: Pick<TokenizedAsset, "rwaId" | "issuer" | "issuerId" | "kind" | "mint">,
  ref: ReferenceMapping | null,
): TokenizedAsset {
  return {
    id: row.id,
    symbol: row.symbol.toUpperCase(),
    name: row.name,
    ...base,
    ticker: ref?.kind === "listed" ? ref.ticker : null,
    privateCompany: ref?.kind === "private",
    basisRatio: null,
    basisDiffers: false,
    image: row.image ?? null,
    price: row.current_price ?? null,
    change24h: row.price_change_percentage_24h ?? null,
    volume24h: row.total_volume ?? null,
    marketCap: row.market_cap ?? null,
    lastUpdated: row.last_updated ?? null,
  };
}

/**
 * Previous asset source: category markets plus Solana mints from /coins/list,
 * issuer read from the coin name. Kept as the fallback for tokens Coingecko
 * has not linked to an RWA (on 2 Dec 2026, only "SHEIN xStock"), and for when
 * the RWA endpoints fail.
 */
async function getCategorySolanaAssets(): Promise<TokenizedAsset[]> {
  // With a key, fetch in parallel; the public API's low limit is enforced by throttle() anyway.
  const [mints, etfs, stocks] = await Promise.all([
    getSolanaMints(),
    getCategoryMarkets(CATEGORIES.etf),
    getCategoryMarkets(CATEGORIES.stock),
  ]);

  const assets = new Map<string, TokenizedAsset>();
  const add = (rows: CoinMarket[], kind: AssetKind) => {
    for (const row of rows) {
      const mint = mints[row.id];
      // A coin in both categories keeps its first kind (ETFs are added first).
      if (!mint || assets.has(row.id)) continue;
      const base = { rwaId: null, issuer: issuerFromName(row.name), issuerId: null, kind, mint };
      assets.set(row.id, toAsset(row, base, mapToReference(row.name, row.symbol)));
    }
  };
  add(etfs, "etf");
  add(stocks, "stock");
  return [...assets.values()];
}

/**
 * Tokenised stocks and ETFs that have a Solana mint, with Coingecko market data.
 * Source: the RWA token index (RWA id, issuer, mint; live or snapshot), priced
 * live per token with /coins/markets; tokens missing from the index come from
 * the category path.
 */
export async function getSolanaTokenizedAssets(): Promise<TokenizedAsset[]> {
  const assets = new Map<string, TokenizedAsset>();
  // Independent fetches run in parallel (well under the Analyst rate limit);
  // the category fallback starts now and is awaited below.
  const category = getCategorySolanaAssets();
  category.catch(() => {}); // handled below

  let rwaOk = false;
  try {
    const { tokens } = await getSolanaRwaTokens();
    const [etfRwas, stockRwas, markets] = await Promise.all([
      getRwaMarkets("etf"),
      getRwaMarkets("stock"),
      getCoinMarkets(tokens.map((t) => t.coinId)),
    ]);
    // Coingecko's per-RWA price (one share, across issuers), to catch tokens on another basis.
    const rwaPrice = new Map<string, number>();
    for (const r of [...etfRwas, ...stockRwas]) {
      const p = r.tokenized_market_data?.current_price;
      if (typeof p === "number" && p > 0) rwaPrice.set(r.id, p);
    }
    for (const t of tokens) {
      const row = markets.get(t.coinId);
      // Skip tokens Coingecko lists without market data (about 440 on 2 Dec 2026,
      // mostly new xStocks): the old category path never included them either.
      if (!row || row.current_price == null) continue;
      const base = { rwaId: t.rwa.id, issuer: t.issuer, issuerId: t.issuerId, kind: t.kind, mint: t.mint };
      const asset = toAsset(row, base, referenceForRwa(t.rwa));
      const ref = rwaPrice.get(t.rwa.id);
      if (ref && asset.price) {
        asset.basisRatio = asset.price / ref;
        asset.basisDiffers = basisDiffers(asset.basisRatio);
      }
      assets.set(t.coinId, asset);
    }
    rwaOk = true;
  } catch (error) {
    console.error("Coingecko RWA endpoints failed; using the category path only:", error);
  }

  try {
    for (const asset of await category) {
      if (!assets.has(asset.id)) assets.set(asset.id, asset);
    }
  } catch (error) {
    if (!rwaOk) throw error;
    console.warn("Coingecko category path failed; serving RWA data only:", error);
  }

  return [...assets.values()].sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0));
}

// ---------------------------------------------------------------------------
// Liquidity and Solana activity
// ---------------------------------------------------------------------------

/** Trading data and tickers change quickly. */
const LIVE_CACHE = { stale: 60, revalidate: 120, expire: 600 };

/** One market (CEX or DEX pair) for a token of an RWA, from /rwas/{id}/tickers?depth=true. */
export interface RwaTicker {
  /** Token symbol on a CEX; contract address / mint on a DEX. */
  base: string;
  target: string;
  market: { name: string; identifier: string };
  /** Coingecko coin id of the token traded. */
  coin_id: string;
  /** Coingecko coin id of the quote asset (e.g. "usd-coin"), when known. */
  target_coin_id: string | null;
  converted_last: { usd: number | null } | null;
  converted_volume: { usd: number | null } | null;
  /** USD needed to move the price up / down 2%; null where Coingecko has no order book depth. */
  cost_to_move_up_usd: number | null;
  cost_to_move_down_usd: number | null;
  bid_ask_spread_percentage: number | null;
  last_traded_at: string | null;
  is_anomaly: boolean;
  is_stale: boolean;
  trade_url: string | null;
}

/** Every CEX and DEX market for every token of an RWA, with ±2% depth. Null when no such RWA. */
async function getRwaTickersUncached(id: string): Promise<RwaTicker[] | null> {

  const rows: RwaTicker[] = [];
  for (let page = 1; page <= 10; page++) {
    const res = await orNotFound(
      cgFetch<{ tickers?: RwaTicker[] }>(`/rwas/${encodeURIComponent(id)}/tickers`, { depth: true, page }),
    );
    if (!res) return page === 1 ? null : rows;
    const batch = res.tickers ?? [];
    rows.push(
      ...batch.map((t) => ({
        base: t.base,
        target: t.target,
        market: { name: t.market?.name, identifier: t.market?.identifier },
        coin_id: t.coin_id,
        target_coin_id: t.target_coin_id ?? null,
        converted_last: t.converted_last ? { usd: t.converted_last.usd ?? null } : null,
        converted_volume: t.converted_volume ? { usd: t.converted_volume.usd ?? null } : null,
        cost_to_move_up_usd: t.cost_to_move_up_usd ?? null,
        cost_to_move_down_usd: t.cost_to_move_down_usd ?? null,
        bid_ask_spread_percentage: t.bid_ask_spread_percentage ?? null,
        last_traded_at: t.last_traded_at ?? null,
        is_anomaly: !!t.is_anomaly,
        is_stale: !!t.is_stale,
        trade_url: t.trade_url ?? null,
      })),
    );
    if (batch.length < 100) break;
  }
  return rows;
}

/** A Solana DEX pool holding a token (Coingecko onchain / GeckoTerminal). */
export interface SolanaPool {
  address: string;
  name: string;
  dex: string | null;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  priceUsd: number | null;
  trades24h: number | null;
  createdAt: string | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

interface OnchainPool {
  id: string;
  attributes: {
    address: string;
    name: string;
    pool_created_at?: string | null;
    base_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    volume_usd?: { h24?: string | null };
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: { dex?: { data?: { id?: string } } };
}

/** Top Solana pools for a mint (up to 20, by liquidity). Empty when the token has none. */
async function getSolanaTokenPoolsUncached(mint: string): Promise<SolanaPool[]> {

  const res = await orNotFound(
    cgFetch<{ data?: OnchainPool[] }>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools`),
  );
  return (res?.data ?? []).map((p) => {
    const tx = p.attributes.transactions?.h24;
    return {
      address: p.attributes.address,
      name: p.attributes.name,
      dex: p.relationships?.dex?.data?.id ?? null,
      reserveUsd: num(p.attributes.reserve_in_usd),
      volume24hUsd: num(p.attributes.volume_usd?.h24),
      priceUsd: num(p.attributes.base_token_price_usd),
      trades24h: tx ? (tx.buys ?? 0) + (tx.sells ?? 0) : null,
      createdAt: p.attributes.pool_created_at ?? null,
    };
  });
}

/** One onchain trade of a token on Solana. */
export interface SolanaTrade {
  time: string;
  kind: "buy" | "sell";
  /** Token price in USD at the trade. */
  priceUsd: number | null;
  /** Amount of the token bought or sold. */
  tokenAmount: number | null;
  volumeUsd: number | null;
  pool: string;
  dex: string | null;
  txHash: string;
  wallet: string | null;
  anomalous: boolean;
}

interface OnchainTrade {
  attributes: {
    block_timestamp: string;
    kind: "buy" | "sell";
    tx_hash: string;
    tx_from_address?: string | null;
    pool_address: string;
    pool_dex?: string | null;
    from_token_address: string;
    to_token_address: string;
    from_token_amount?: string | null;
    to_token_amount?: string | null;
    price_from_in_usd?: string | null;
    price_to_in_usd?: string | null;
    volume_in_usd?: string | null;
    is_anomalous?: boolean;
  };
}

/** Latest trades (up to 300, past 24 hours) of a mint across Solana pools, newest first. */
async function getSolanaTokenTradesUncached(mint: string): Promise<SolanaTrade[]> {

  const res = await orNotFound(
    cgFetch<{ data?: OnchainTrade[] }>(`/onchain/networks/solana/tokens/${encodeURIComponent(mint)}/trades`),
  );
  return (res?.data ?? []).map(({ attributes: a }) => {
    // The token is the side that leaves the wallet on a sell and arrives on a buy.
    const tokenIsFrom = a.from_token_address === mint;
    return {
      time: a.block_timestamp,
      kind: a.kind,
      priceUsd: num(tokenIsFrom ? a.price_from_in_usd : a.price_to_in_usd),
      tokenAmount: num(tokenIsFrom ? a.from_token_amount : a.to_token_amount),
      volumeUsd: num(a.volume_in_usd),
      pool: a.pool_address,
      dex: a.pool_dex ?? null,
      txHash: a.tx_hash,
      wallet: a.tx_from_address ?? null,
      anomalous: !!a.is_anomalous,
    };
  });
}

// ---------------------------------------------------------------------------
// Wallet, where-to-buy and simulator (merged from coingecko-extra.ts so every
// call shares one rate-limited client and key)
// ---------------------------------------------------------------------------

// Coin tickers

interface RawTicker {
  base: string;
  target: string;
  market: { name: string; identifier: string; has_trading_incentive?: boolean };
  last: number | null;
  converted_last?: { usd?: number };
  converted_volume?: { usd?: number };
  trust_score: string | null;
  bid_ask_spread_percentage: number | null;
  is_anomaly: boolean;
  is_stale: boolean;
  trade_url: string | null;
  coin_id?: string;
  target_coin_id?: string;
}

/** Coingecko quotes DEX pairs by contract address (sometimes upper-cased), CEX pairs by ticker. */
const ADDRESS_LIKE = /^[0-9A-Za-z]{32,44}$/;

/** USDC, USDT and wrapped SOL mints. */
const QUOTE_MINTS = [
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  "So11111111111111111111111111111111111111112",
];

/**
 * Places that trade a coin, from Coingecko /coins/{id}/tickers, keeping only
 * tickers with a trade URL that are neither stale nor flagged as anomalies.
 */
async function getCoinVenuesUncached(coinId: string, mint: string): Promise<Venue[]> {

  const data = await cgFetch<{ tickers: RawTicker[] }>(`/coins/${encodeURIComponent(coinId)}/tickers`, {
    order: "volume_desc",
  });
  const mintLower = mint.toLowerCase();
  const seen = new Set<string>();
  const venues: Venue[] = [];
  for (const t of data.tickers ?? []) {
    if (!t.trade_url || t.is_anomaly || t.is_stale) continue;
    // Only follow https links.
    if (!/^https:\/\//i.test(t.trade_url)) continue;
    const isDex = ADDRESS_LIKE.test(t.base) || ADDRESS_LIKE.test(t.target);
    let tradeUrl = t.trade_url.trim();
    if (isDex) {
      const base = t.base.toLowerCase();
      const target = t.target.toLowerCase();
      if (base !== mintLower && target !== mintLower) continue;
      // Keep pools quoted against USDC, USDT or SOL: the ones a buyer can use directly.
      const other = base === mintLower ? target : base;
      if (!QUOTE_MINTS.some((m) => m.toLowerCase() === other)) continue;
      // Some trade URLs carry lower-cased mints; base58 is case-sensitive, so restore them.
      for (const address of [mint, ...QUOTE_MINTS]) {
        tradeUrl = tradeUrl.replaceAll(address.toLowerCase(), address);
      }
    }
    const side = (s: string, id: string | undefined) => (ADDRESS_LIKE.test(s) ? (id ?? `${s.slice(0, 4)}…`) : s);
    const pair = `${side(t.base, t.coin_id)}/${side(t.target, t.target_coin_id)}`;
    const dedupe = `${t.market.identifier}|${tradeUrl}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    venues.push({
      market: t.market.name,
      marketId: t.market.identifier,
      type: isDex ? "solana-dex" : "exchange",
      pair,
      priceUsd: t.converted_last?.usd ?? null,
      volume24hUsd: t.converted_volume?.usd ?? null,
      spreadPct: t.bid_ask_spread_percentage,
      trustScore: t.trust_score,
      tradeUrl,
    });
  }
  return venues;
}

// Daily history

const DAY_MS = 86_400_000;

/**
 * Daily USD closes from Coingecko /coins/{id}/market_chart (interval=daily).
 * Coingecko stamps daily points at 00:00 UTC and appends a live "now" point,
 * which we drop so every step is one whole day. Null when Coingecko has no
 * such coin (returned, not thrown, so "not found" is cached like any other answer).
 */
async function getDailyPricesUncached(coinId: string, days: number): Promise<DailyPrice[] | null> {

  const data = await orNotFound(
    cgFetch<{ prices: [number, number][] }>(`/coins/${encodeURIComponent(coinId)}/market_chart`, {
      vs_currency: "usd",
      days,
      interval: "daily",
    }),
  );
  if (!data) return null;
  const byDay = new Map<number, number>();
  for (const [ts, price] of data.prices ?? []) {
    if (!Number.isFinite(price) || price <= 0) continue;
    if (ts % DAY_MS !== 0) continue; // the live point
    byDay.set(ts, price);
  }
  return [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([t, price]) => ({ t, price }));
}

// One coin

export interface CoinMarketSnapshot {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  price: number | null;
  change24h: number | null;
  volume24h: number | null;
  lastUpdated: string | null;
}

/**
 * Price, logo and 24h change for one coin, from /coins/markets?ids=<id> (one
 * call). Cached for a minute. Null when Coingecko doesn't know the id.
 */
async function getCoinMarketUncached(coinId: string): Promise<CoinMarketSnapshot | null> {

  const rows = await cgFetch<
    {
      id: string;
      symbol: string;
      name: string;
      image?: string | null;
      current_price?: number | null;
      price_change_percentage_24h?: number | null;
      total_volume?: number | null;
      last_updated?: string | null;
    }[]
  >("/coins/markets", { vs_currency: "usd", ids: coinId, price_change_percentage: "24h" });
  const row = rows.find((r) => r.id === coinId);
  if (!row) return null;
  return {
    id: row.id,
    symbol: row.symbol.toUpperCase(),
    name: row.name,
    image: row.image ?? null,
    price: row.current_price ?? null,
    change24h: row.price_change_percentage_24h ?? null,
    volume24h: row.total_volume ?? null,
    lastUpdated: row.last_updated ?? null,
  };
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
export const getSolanaMints = cached(getSolanaMintsUncached, "getSolanaMints", COIN_LIST_CACHE.revalidate);
const getCategoryMarketsPage = cached(getCategoryMarketsPageUncached, "getCategoryMarketsPage", MARKETS_CACHE.revalidate);
const getRwaMarketsPage = cached(getRwaMarketsPageUncached, "getRwaMarketsPage", MARKETS_CACHE.revalidate);
export const getRwa = cached(getRwaUncached, "getRwa", RWA_DETAIL_CACHE.revalidate);
export const getRwaChart = cached(getRwaChartUncached, "getRwaChart", CHART_CACHE.revalidate);
const getCoinMarketsByIds = cached(getCoinMarketsByIdsUncached, "getCoinMarketsByIds", MARKETS_CACHE.revalidate);
export const getRwaTickers = cached(getRwaTickersUncached, "getRwaTickers", LIVE_CACHE.revalidate);
export const getSolanaTokenPools = cached(getSolanaTokenPoolsUncached, "getSolanaTokenPools", LIVE_CACHE.revalidate);
export const getSolanaTokenTrades = cached(getSolanaTokenTradesUncached, "getSolanaTokenTrades", LIVE_CACHE.revalidate);
export const getCoinVenues = cached(getCoinVenuesUncached, "getCoinVenues", 600);
export const getDailyPrices = cached(getDailyPricesUncached, "getDailyPrices", 3600);
export const getCoinMarket = cached(getCoinMarketUncached, "getCoinMarket", 60);

/** CoinGecko returns four-hour candles for seven days on the public plan. */
async function tokenCandles(coinId: string): Promise<CandleHistory> {
  const hourly = apiKey() !== undefined;
  const rows = await orNotFound(cgFetch<number[][]>(`/coins/${encodeURIComponent(coinId)}/ohlc`, {
    vs_currency: "usd",
    days: 7,
    ...(hourly ? { interval: "hourly" } : {}),
  }));
  const byTime = new Map<number, TokenCandle>();
  for (const [ms, open, high, low, close] of rows ?? []) {
    if (![ms, open, high, low, close].every(n => Number.isFinite(n) && n > 0)) continue;
    if (high < Math.max(open, close) || low > Math.min(open, close)) continue;
    const time = Math.floor(ms / 1000);
    byTime.set(time, { time, open, high, low, close });
  }
  return { candles: [...byTime.values()].sort((a, b) => a.time - b.time), hours: hourly ? 1 : 4 };
}

export const getTokenCandles = cached(tokenCandles, "getTokenCandles", 900);
