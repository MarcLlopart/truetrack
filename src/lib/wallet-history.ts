import "server-only";

import { cached } from "@/lib/cache";

import { USDC_MINT } from "./addresses";
import { getCoinMarket, getDailyPrices, getSolanaRwaTokens, getSolanaTokenizedAssets } from "./coingecko";
import { getWalletTokenBalances, rpcUrl, usingCustomRpc } from "./solana";

/**
 * A wallet's history in truetrack's listed tokenised stocks and ETFs, rebuilt
 * from onchain transactions, with cost basis, PnL, ROI and a daily value series.
 *
 * Method
 * - Every transaction that changed the wallet's balance of a listed asset is
 *   read (Helius getTransactionsForAddress, which includes the wallet's token
 *   accounts; plain RPC fallback otherwise). Classification uses the wallet's
 *   own balance changes in that transaction, not program-specific parsing:
 *   - buy: the asset came in and USDC/USDT or SOL went out;
 *   - sell: the asset went out and USDC/USDT or SOL came in;
 *   - transfer in / out: the asset moved with nothing paid or received;
 *   - other: swapped against a listed asset or another token.
 * - Cost basis: average cost. Buys and sells use the amounts actually paid or
 *   received in the transaction (USDC/USDT at $1; SOL at CoinGecko's daily SOL
 *   price for that day). Transfers in and "other" acquisitions are valued at
 *   CoinGecko's daily price of the token for that day, and labelled so.
 *   Transfers out leave at average cost and realise nothing.
 * - If the wallet held an asset before the oldest transaction read (history
 *   capped, or the asset arrived in a way we can't see), that opening amount
 *   has no known cost: the asset's cost basis, PnL and ROI are null, never guessed.
 * - ROI = (realised + unrealised PnL) / invested, where invested = cost of
 *   everything acquired minus the average cost of amounts transferred out
 *   (so moving tokens out and back in is not counted twice).
 */

export const MAX_TRANSACTIONS = 1000;
const PAGE = 100;
const FALLBACK_MAX_TRANSACTIONS = 100;
const DUST = 1e-9;
/**
 * SOL moves of at least this much are always a payment. Smaller ones may be
 * rent, fees or tips, so they count only when their value is within 0.5-2x the
 * tokens' CoinGecko value that day (so micro-trades are still caught).
 */
const SOL_PAYMENT_MIN = 0.01;
/** A stablecoin move smaller than this is not treated as a payment. */
const STABLE_PAYMENT_MIN = 0.000001;

const USDT_MINT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const WSOL_MINT = "So11111111111111111111111111111111111111112";
const STABLES = new Set([USDC_MINT, USDT_MINT]);

// ---------------------------------------------------------------------------
// Types (the API response)
// ---------------------------------------------------------------------------

export type EventKind = "buy" | "sell" | "transfer_in" | "transfer_out" | "swap_in" | "swap_out";

export type HistoryEvent = {
  signature: string;
  time: string;
  kind: EventKind;
  coinId: string;
  symbol: string;
  /** Token amount moved (positive). */
  quantity: number;
  /** USD paid (acquisitions) or received (disposals); null when no price was available. */
  valueUsd: number | null;
  /** Where `valueUsd` comes from. */
  valuation: "paid_usd_stablecoin" | "paid_sol_at_coingecko_daily" | "coingecko_daily_price" | "average_cost" | "none";
};

export type AssetPnl = {
  coinId: string;
  mint: string;
  symbol: string;
  name: string;
  issuer: string | null;
  rwaId: string | null;
  /** Current onchain balance. */
  quantity: number;
  /** CoinGecko price now. */
  priceUsd: number | null;
  valueUsd: number | null;
  /** Average-cost basis of the amount still held; null when an opening balance has unknown cost. */
  costBasisUsd: number | null;
  averageCostUsd: number | null;
  realisedPnlUsd: number | null;
  unrealisedPnlUsd: number | null;
  totalPnlUsd: number | null;
  /** Total PnL / invested, percent. */
  roiPct: number | null;
  /** Cost of everything acquired (buys, valued transfers in) minus the average cost of amounts transferred out. */
  investedUsd: number | null;
  firstBuyAt: string | null;
  firstAcquiredAt: string | null;
  /** CoinGecko logo URL. */
  image: string | null;
  counts: Record<EventKind, number>;
  /** Amount held before the oldest transaction read, with no known cost. */
  openingQuantity: number;
  costComplete: boolean;
  notes: string[];
};

export type WalletHistory = {
  owner: string;
  method: {
    costBasis: "average_cost";
    roi: string;
    valuation: string;
  };
  coverage: {
    source: "helius_getTransactionsForAddress" | "rpc_signatures";
    transactionsRead: number;
    /** Transactions that changed a listed asset. */
    assetTransactions: number;
    limit: number;
    /** True when the wallet's full history was read; false when the limit was reached. */
    complete: boolean;
    from: string | null;
    to: string | null;
    skipped: { reason: string; count: number }[];
  };
  assets: AssetPnl[];
  totals: {
    valueUsd: number;
    /** Sums over assets with complete cost data only; see `totals.assetsWithUnknownCost`. */
    costBasisUsd: number | null;
    realisedPnlUsd: number | null;
    unrealisedPnlUsd: number | null;
    totalPnlUsd: number | null;
    roiPct: number | null;
    investedUsd: number | null;
    assetsWithUnknownCost: number;
  };
  /** End-of-day portfolio value (listed assets only), oldest first. Null on days without a price for a held asset. */
  daily: {
    date: string;
    valueUsd: number | null;
    /**
     * Average-cost basis of the listed assets held at the end of the day. Null
     * when any asset held that day has an unknown cost (or no history covers it).
     */
    costBasisUsd: number | null;
  }[];
  events: HistoryEvent[];
  sources: { onchain: string; prices: string };
  attribution: string;
  fetchedAt: string;
};

// ---------------------------------------------------------------------------
// Onchain history
// ---------------------------------------------------------------------------

type TokenBal = { mint: string; owner?: string; uiTokenAmount: { uiAmountString?: string; amount: string; decimals: number } };
type RawTx = {
  blockTime: number | null;
  meta: {
    err: unknown;
    fee: number;
    preBalances: number[];
    postBalances: number[];
    preTokenBalances?: TokenBal[];
    postTokenBalances?: TokenBal[];
  } | null;
  transaction: { signatures: string[]; message: { accountKeys: (string | { pubkey: string })[] } };
};

class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(rpcUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      cache: "no-store",
    });
    const body = res.ok ? ((await res.json()) as { result?: T; error?: { code: number; message: string } }) : null;
    if (body && !body.error) return body.result as T;
    const limited = res.status === 429 || body?.error?.code === 429;
    if (limited && attempt < 3) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    // Never include the RPC URL: it carries the provider key.
    throw new RpcError(`Solana RPC ${method} failed: ${body?.error ? body.error.message : `HTTP ${res.status}`}`, body?.error?.code ?? res.status);
  }
}

type Fetched = { txs: RawTx[]; complete: boolean; source: WalletHistory["coverage"]["source"]; limit: number };

/** Helius: full transactions touching the wallet or its token accounts, newest first. */
async function fetchHelius(owner: string): Promise<Fetched> {
  const txs: RawTx[] = [];
  let token: string | undefined;
  let complete = false;
  while (txs.length < MAX_TRANSACTIONS) {
    const res = await rpcCall<{ data: RawTx[]; paginationToken?: string | null }>("getTransactionsForAddress", [
      owner,
      {
        transactionDetails: "full",
        encoding: "jsonParsed",
        maxSupportedTransactionVersion: 1,
        sortOrder: "desc",
        limit: PAGE,
        filters: { status: "succeeded", tokenAccounts: "balanceChanged" },
        ...(token ? { paginationToken: token } : {}),
      },
    ]);
    txs.push(...res.data);
    token = res.paginationToken ?? undefined;
    if (!token || res.data.length === 0) {
      complete = true;
      break;
    }
  }
  return { txs: txs.slice(0, MAX_TRANSACTIONS), complete, source: "helius_getTransactionsForAddress", limit: MAX_TRANSACTIONS };
}

/**
 * Standard RPC fallback: signatures for the wallet and for its current token
 * accounts of listed assets (incoming transfers only touch the token account),
 * then each transaction. Capped lower: one call per transaction.
 */
async function fetchPlain(owner: string, listedMints: Set<string>): Promise<Fetched> {
  const accounts = new Set<string>([owner]);
  for (const programId of ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"]) {
    const r = await rpcCall<{ value: { pubkey: string; account: { data: { parsed: { info: { mint: string } } } } }[] }>(
      "getTokenAccountsByOwner",
      [owner, { programId }, { encoding: "jsonParsed" }],
    );
    for (const a of r.value) if (listedMints.has(a.account.data.parsed.info.mint)) accounts.add(a.pubkey);
  }
  const sigs = new Map<string, number>();
  let more = false;
  for (const a of accounts) {
    const list = await rpcCall<{ signature: string; blockTime: number | null; err: unknown }[]>("getSignaturesForAddress", [
      a,
      { limit: FALLBACK_MAX_TRANSACTIONS },
    ]);
    if (list.length === FALLBACK_MAX_TRANSACTIONS) more = true;
    for (const s of list) if (!s.err) sigs.set(s.signature, s.blockTime ?? 0);
  }
  const newest = [...sigs.entries()].sort((a, b) => b[1] - a[1]).slice(0, FALLBACK_MAX_TRANSACTIONS);
  if (sigs.size > FALLBACK_MAX_TRANSACTIONS) more = true;
  const txs: RawTx[] = [];
  for (const [sig] of newest) {
    const tx = await rpcCall<RawTx | null>("getTransaction", [sig, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1 }]);
    if (tx) txs.push(tx);
  }
  return { txs, complete: !more, source: "rpc_signatures", limit: FALLBACK_MAX_TRANSACTIONS };
}

async function fetchTransactions(owner: string, listedMints: Set<string>): Promise<Fetched> {
  try {
    return await fetchHelius(owner);
  } catch (error) {
    // -32601: method not found (not a Helius endpoint).
    if (error instanceof RpcError && (error.code === -32601 || error.code === 404 || error.code === 400)) {
      return fetchPlain(owner, listedMints);
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Per-transaction balance changes
// ---------------------------------------------------------------------------

type Delta = { sig: string; time: number; tokens: Map<string, number>; sol: number };

const ui = (b: TokenBal) => Number(b.uiTokenAmount.uiAmountString ?? Number(b.uiTokenAmount.amount) / 10 ** b.uiTokenAmount.decimals);

function deltaOf(tx: RawTx, owner: string): Delta | null {
  const m = tx.meta;
  if (!m || m.err || tx.blockTime == null) return null;
  const tokens = new Map<string, number>();
  for (const b of m.preTokenBalances ?? []) if (b.owner === owner) tokens.set(b.mint, (tokens.get(b.mint) ?? 0) - ui(b));
  for (const b of m.postTokenBalances ?? []) if (b.owner === owner) tokens.set(b.mint, (tokens.get(b.mint) ?? 0) + ui(b));
  for (const [k, v] of tokens) if (Math.abs(v) < DUST) tokens.delete(k);
  const keys = tx.transaction.message.accountKeys.map((k) => (typeof k === "string" ? k : k.pubkey));
  const i = keys.indexOf(owner);
  let sol = i >= 0 ? (m.postBalances[i] - m.preBalances[i]) / 1e9 : 0;
  if (i === 0) sol += m.fee / 1e9; // the network fee is not part of a payment
  sol += tokens.get(WSOL_MINT) ?? 0;
  tokens.delete(WSOL_MINT);
  return { sig: tx.transaction.signatures[0], time: tx.blockTime * 1000, tokens, sol };
}

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

const DAY = 86_400_000;
const dayKey = (ms: number) => new Date(Math.floor(ms / DAY) * DAY).toISOString().slice(0, 10);

/** CoinGecko daily prices (00:00 UTC points) by YYYY-MM-DD, enough days back to cover `since`. */
async function dailyPriceMap(coinId: string, since: number): Promise<Map<string, number>> {
  const need = Math.ceil((Date.now() - since) / DAY) + 2;
  const days = [90, 180, 365, 730, 1095].find((d) => d >= need) ?? 1095; // fixed buckets share the cache
  const points = (await getDailyPrices(coinId, days)) ?? [];
  return new Map(points.map((p) => [dayKey(p.t), p.price]));
}

/** Price for the day of `ms` (its 00:00 UTC point), or the latest earlier point within 3 days. */
function priceOn(map: Map<string, number> | undefined, ms: number): number | null {
  if (!map) return null;
  for (let i = 0; i <= 3; i++) {
    const p = map.get(dayKey(ms - i * DAY));
    if (p != null) return p;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const zeroCounts = (): Record<EventKind, number> => ({ buy: 0, sell: 0, transfer_in: 0, transfer_out: 0, swap_in: 0, swap_out: 0 });

async function getWalletHistoryUncached(owner: string): Promise<WalletHistory> {

  // Listed assets: the RWA index (all Solana tokens of stock/ETF RWAs), joined with live prices.
  const [{ tokens: index }, assets, balances] = await Promise.all([
    getSolanaRwaTokens(),
    getSolanaTokenizedAssets(),
    getWalletTokenBalances(owner),
  ]);
  const byMint = new Map(index.map((t) => [t.mint, t]));
  for (const a of assets) {
    if (!byMint.has(a.mint)) {
      byMint.set(a.mint, {
        coinId: a.id, symbol: a.symbol, name: a.name, mint: a.mint, issuer: a.issuer, issuerId: a.issuerId, kind: a.kind,
        rwa: { id: a.rwaId ?? a.id, symbol: a.symbol, name: a.name },
      });
    }
  }
  const priceByMint = new Map<string, { price: number | null; image: string | null }>(
    assets.map((a) => [a.mint, { price: a.price, image: a.image }]),
  );
  const listed = new Set(byMint.keys());

  const fetched = await fetchTransactions(owner, listed);
  const deltas = fetched.txs.map((t) => deltaOf(t, owner)).filter((d): d is Delta => d != null).sort((a, b) => a.time - b.time);
  const skippedFailed = fetched.txs.length - deltas.length;
  const relevant = deltas.filter((d) => [...d.tokens.keys()].some((m) => listed.has(m)));

  const current = new Map(balances.filter((b) => listed.has(b.mint)).map((b) => [b.mint, b.uiAmount]));
  const mints = new Set<string>([...current.keys(), ...relevant.flatMap((d) => [...d.tokens.keys()].filter((m) => listed.has(m)))]);

  // Held tokens the shared asset list has no price for (e.g. a CoinGecko batch failed): ask CoinGecko directly.
  await Promise.all(
    [...current.entries()]
      .filter(([m, q]) => q > DUST && priceByMint.get(m)?.price == null)
      .map(async ([m]) => {
        const market = await getCoinMarket(byMint.get(m)!.coinId).catch(() => null);
        if (market?.price != null) priceByMint.set(m, { price: market.price, image: market.image });
      }),
  );

  // Daily CoinGecko prices for every asset involved, and SOL for SOL-paid trades.
  const since = relevant[0]?.time ?? Date.now();
  const priceMaps = new Map<string, Map<string, number>>();
  const missingPrices: string[] = [];
  await Promise.all(
    [...mints].map(async (mint) => {
      const coinId = byMint.get(mint)!.coinId;
      try {
        priceMaps.set(mint, await dailyPriceMap(coinId, since));
      } catch {
        missingPrices.push(coinId);
      }
    }),
  );
  let solPrices: Map<string, number> | undefined;
  if (relevant.some((d) => Math.abs(d.sol) > 0)) {
    solPrices = await dailyPriceMap("solana", since).catch(() => undefined);
  }

  // Opening balances: what the wallet held before the oldest transaction read.
  const net = new Map<string, number>();
  for (const d of relevant) for (const [m, v] of d.tokens) if (listed.has(m)) net.set(m, (net.get(m) ?? 0) + v);
  const opening = new Map<string, number>();
  for (const m of mints) {
    const o = (current.get(m) ?? 0) - (net.get(m) ?? 0);
    opening.set(m, Math.abs(o) < 1e-6 ? 0 : o);
  }

  type Pos = {
    qty: number; cost: number; costKnown: boolean; realised: number; invested: number;
    firstBuy: number | null; firstAcq: number | null; counts: Record<EventKind, number>; notes: Set<string>;
  };
  const pos = new Map<string, Pos>();
  for (const m of mints) {
    const o = opening.get(m)!;
    pos.set(m, {
      qty: Math.max(o, 0), cost: 0, costKnown: o <= 0, realised: 0, invested: 0,
      firstBuy: null, firstAcq: null, counts: zeroCounts(), notes: new Set(),
    });
    if (o > 0) {
      pos.get(m)!.notes.add(
        fetched.complete
          ? `${fmtQty(o)} held before any transaction we could read; its cost is unknown`
          : `${fmtQty(o)} held before the oldest transaction read (history limit reached); its cost is unknown`,
      );
    }
    if (o < 0) pos.get(m)!.notes.add("The transactions read add up to more than the current balance; check the wallet's other accounts");
  }

  // Each asset's cost basis over time (after every event), for the daily cost series.
  const costLine = new Map<string, { t: number; cost: number; known: boolean }[]>(
    [...mints].map((m) => [m, [{ t: -Infinity, cost: 0, known: pos.get(m)!.costKnown }]]),
  );
  const events: HistoryEvent[] = [];
  for (const d of relevant) {
    const stable = [...d.tokens].filter(([m]) => STABLES.has(m)).reduce((s, [, v]) => s + v, 0);
    const assetLegs = [...d.tokens].filter(([m]) => listed.has(m));
    const otherTokens = [...d.tokens.keys()].some((m) => !listed.has(m) && !STABLES.has(m));
    const single = assetLegs.length === 1 && !otherTokens;

    for (const [mint, q] of assetLegs) {
      const meta = byMint.get(mint)!;
      const p = pos.get(mint)!;
      const qty = Math.abs(q);
      const market = priceOn(priceMaps.get(mint), d.time);
      let kind: EventKind;
      let value: number | null;
      let valuation: HistoryEvent["valuation"];

      // What was paid (buys, dir -1) or received (sells, dir +1) in this transaction, if anything.
      const payment = (dir: 1 | -1): { usd: number | null; valuation: HistoryEvent["valuation"] } | null => {
        if (!single) return null;
        if (dir * stable >= STABLE_PAYMENT_MIN) return { usd: dir * stable, valuation: "paid_usd_stablecoin" };
        const sol = dir * d.sol;
        if (sol <= 0) return null;
        const sp = priceOn(solPrices, d.time);
        if (sol >= SOL_PAYMENT_MIN) return sp == null ? { usd: null, valuation: "none" } : { usd: sol * sp, valuation: "paid_sol_at_coingecko_daily" };
        // A small SOL move is a payment only if it matches the tokens' market value (else it's rent or fees).
        if (sp == null || market == null || qty * market <= 0) return null;
        const ratio = (sol * sp) / (qty * market);
        return ratio >= 0.5 && ratio <= 2 ? { usd: sol * sp, valuation: "paid_sol_at_coingecko_daily" } : null;
      };
      const atMarket = () =>
        [market == null ? null : qty * market, market == null ? "none" : "coingecko_daily_price"] as const;

      if (q > 0) {
        const paid = payment(-1);
        if (paid) [kind, value, valuation] = ["buy", paid.usd, paid.valuation];
        else [kind, value, valuation] = [single ? "transfer_in" : "swap_in", ...atMarket()];
        p.counts[kind]++;
        p.firstAcq ??= d.time;
        if (kind === "buy") p.firstBuy ??= d.time;
        if (value == null) {
          p.costKnown = false;
          p.notes.add("An acquisition could not be valued (no price for that day)");
        } else {
          p.cost += value;
          p.invested += value;
        }
        p.qty += qty;
        costLine.get(mint)!.push({ t: d.time, cost: p.cost, known: p.costKnown });
      } else {
        const avg = p.qty > DUST ? p.cost / p.qty : 0;
        const removedCost = avg * Math.min(qty, p.qty);
        const got = payment(1);
        if (got) [kind, value, valuation] = ["sell", got.usd, got.valuation];
        else if (single) [kind, value, valuation] = ["transfer_out", removedCost, "average_cost"];
        else [kind, value, valuation] = ["swap_out", ...atMarket()];
        p.counts[kind]++;
        if (kind !== "transfer_out") {
          if (value == null) {
            p.costKnown = false;
            p.notes.add("A disposal could not be valued (no price for that day)");
          } else p.realised += value - removedCost;
        }
        if (qty > p.qty + 1e-6) p.costKnown = false;
        // Capital taken out of the wallet: a transfer out reduces what counts as invested.
        if (kind === "transfer_out") p.invested -= removedCost;
        p.cost -= removedCost;
        p.qty = Math.max(0, p.qty - qty);
        costLine.get(mint)!.push({ t: d.time, cost: Math.max(p.cost, 0), known: p.costKnown });
      }
      events.push({
        signature: d.sig, time: new Date(d.time).toISOString(), kind, coinId: meta.coinId, symbol: meta.symbol.toUpperCase(),
        quantity: round9(qty), valueUsd: value, valuation,
      });
    }
  }

  const out: AssetPnl[] = [];
  for (const m of mints) {
    const meta = byMint.get(m)!;
    const p = pos.get(m)!;
    const qty = current.get(m) ?? 0;
    const price = priceByMint.get(m)?.price ?? null;
    const value = price == null ? null : qty * price;
    const known = p.costKnown;
    const costBasis = known ? Math.max(p.cost, 0) : null;
    const unrealised = known && value != null ? value - costBasis! : null;
    const total = known && unrealised != null ? p.realised + unrealised : null;
    if (missingPrices.includes(meta.coinId)) p.notes.add("CoinGecko price history unavailable for this token");
    if (price == null) p.notes.add("No current CoinGecko price for this token");
    out.push({
      coinId: meta.coinId, mint: m, symbol: meta.symbol.toUpperCase(), name: meta.name, issuer: meta.issuer, rwaId: meta.rwa.id,
      image: priceByMint.get(m)?.image ?? null,
      quantity: round9(qty), priceUsd: price, valueUsd: value,
      costBasisUsd: costBasis, averageCostUsd: known && qty > DUST ? costBasis! / qty : null,
      realisedPnlUsd: known ? p.realised : null, unrealisedPnlUsd: unrealised, totalPnlUsd: total,
      roiPct: total != null && p.invested > 0 ? (total / p.invested) * 100 : null,
      investedUsd: known ? p.invested : null,
      firstBuyAt: p.firstBuy ? new Date(p.firstBuy).toISOString() : null,
      firstAcquiredAt: p.firstAcq ? new Date(p.firstAcq).toISOString() : null,
      counts: p.counts, openingQuantity: round9(opening.get(m) ?? 0), costComplete: known, notes: [...p.notes],
    });
  }
  out.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0) || b.counts.buy + b.counts.sell - (a.counts.buy + a.counts.sell));

  const knownAssets = out.filter((a) => a.costComplete);
  const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
  const tCost = sum(knownAssets.map((a) => a.costBasisUsd));
  const tReal = sum(knownAssets.map((a) => a.realisedPnlUsd));
  const tUnreal = sum(knownAssets.map((a) => a.unrealisedPnlUsd));
  const tInv = sum(knownAssets.map((a) => a.investedUsd));
  const anyKnown = knownAssets.length > 0;

  return {
    owner,
    method: {
      costBasis: "average_cost",
      roi: "(realised + unrealised PnL) / invested; invested = cost of everything acquired minus the average cost of amounts transferred out",
      valuation:
        "Buys and sells at the amounts paid or received in the transaction (USDC/USDT at $1, SOL at CoinGecko's daily SOL price). Transfers in and asset-for-token swaps at CoinGecko's daily price (00:00 UTC) of that day. Transfers out leave at average cost.",
    },
    coverage: {
      source: fetched.source,
      transactionsRead: fetched.txs.length,
      assetTransactions: relevant.length,
      limit: fetched.limit,
      complete: fetched.complete,
      from: deltas[0] ? new Date(deltas[0].time).toISOString() : null,
      to: deltas.length ? new Date(deltas[deltas.length - 1].time).toISOString() : null,
      skipped: [
        ...(skippedFailed > 0 ? [{ reason: "failed or undated transactions", count: skippedFailed }] : []),
        ...(deltas.length - relevant.length > 0
          ? [{ reason: "transactions that did not change a listed asset (SOL, other tokens)", count: deltas.length - relevant.length }]
          : []),
      ],
    },
    assets: out,
    totals: {
      valueUsd: sum(out.map((a) => a.valueUsd)),
      costBasisUsd: anyKnown ? tCost : null,
      realisedPnlUsd: anyKnown ? tReal : null,
      unrealisedPnlUsd: anyKnown ? tUnreal : null,
      totalPnlUsd: anyKnown ? tReal + tUnreal : null,
      roiPct: anyKnown && tInv > 0 ? ((tReal + tUnreal) / tInv) * 100 : null,
      investedUsd: anyKnown ? tInv : null,
      assetsWithUnknownCost: out.length - knownAssets.length,
    },
    daily: dailySeries(relevant, current, mints, priceMaps, listed, since, priceByMint, costLine),
    events: events.reverse().slice(0, 200),
    sources: {
      onchain: fetched.source === "helius_getTransactionsForAddress" ? "Solana via Helius RPC" : `Solana RPC (${usingCustomRpc() ? "custom" : "public"})`,
      prices: "CoinGecko (current and daily prices)",
    },
    attribution: "Data provided by CoinGecko (https://www.coingecko.com)",
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * End-of-day value: balances are rebuilt backwards from today's balances (exact
 * for the window read), times CoinGecko's price at the next day's 00:00 UTC
 * (today: the current price).
 * Capped at 365 days.
 */
function dailySeries(
  relevant: Delta[],
  current: Map<string, number>,
  mints: Set<string>,
  priceMaps: Map<string, Map<string, number>>,
  listed: Set<string>,
  since: number,
  now: Map<string, { price: number | null }>,
  costLine: Map<string, { t: number; cost: number; known: boolean }[]>,
): WalletHistory["daily"] {
  /** Cost basis of everything held at time `at`: null if any held asset's cost is unknown then. */
  const costAt = (at: number, held: Map<string, number>): number | null => {
    let total = 0;
    for (const [m, line] of costLine) {
      if ((held.get(m) ?? 0) <= DUST) continue;
      let point = line[0];
      for (const x of line) if (x.t < at) point = x;
      if (!point.known) return null;
      total += point.cost;
    }
    return total;
  };
  const today = Math.floor(Date.now() / DAY) * DAY;
  const start = Math.max(Math.floor(since / DAY) * DAY, today - 364 * DAY);
  const bal = new Map(current);
  let i = relevant.length - 1;
  const out: WalletHistory["daily"] = [];
  for (let day = today; day >= start; day -= DAY) {
    const end = day + DAY; // balance at the end of `day`
    while (i >= 0 && relevant[i].time >= end) {
      for (const [m, v] of relevant[i].tokens) if (listed.has(m)) bal.set(m, (bal.get(m) ?? 0) - v);
      i--;
    }
    let value = 0;
    let ok = true;
    for (const m of mints) {
      const q = bal.get(m) ?? 0;
      if (q <= DUST) continue;
      // Today: the current price; earlier days: the next day's 00:00 UTC point (that day's close).
      const p = day === today ? (now.get(m)?.price ?? null) : priceOn(priceMaps.get(m), end);
      if (p == null) ok = false;
      else value += q * p;
    }
    out.push({ date: dayKey(day), valueUsd: ok ? value : null, costBasisUsd: costAt(end, bal) });
  }
  return out.reverse();
}

const round9 = (x: number) => Math.round(x * 1e9) / 1e9;

function fmtQty(q: number): string {
  return q.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
export const getWalletHistory = cached(getWalletHistoryUncached, "getWalletHistory", 300);
