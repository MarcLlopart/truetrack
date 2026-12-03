import "server-only";

import {
  COINGECKO_ATTRIBUTION,
  getRwa,
  getRwaTickers,
  getSolanaTokenPools,
  type RwaTicker,
  type SolanaPool,
} from "./coingecko";

/**
 * "How much liquidity backs it": for one RWA, the ±2% order-book depth across
 * every CEX and DEX market of all its tokens (Coingecko /rwas/{id}/tickers),
 * split out for Solana, plus the Solana DEX pools of each Solana token.
 * Markets Coingecko flags as anomalous or stale are left out of every total.
 */

export type DepthTotals = {
  markets: number;
  /** Markets with depth data (the rest have no order book depth from Coingecko). */
  marketsWithDepth: number;
  /** USD to move the price up 2%, summed over markets with depth. */
  costToMoveUp2PctUsd: number;
  /** USD to move the price down 2%, summed over markets with depth. */
  costToMoveDown2PctUsd: number;
  volume24hUsd: number;
};

export type LiquidityResponse = {
  rwa: { id: string; symbol: string; name: string };
  all: DepthTotals;
  /** Markets whose base is one of the RWA's Solana mints (Solana DEX pairs). */
  solana: DepthTotals;
  excluded: { anomalous: number; stale: number };
  topMarkets: {
    market: string;
    pair: string;
    token: string;
    onSolana: boolean;
    volume24hUsd: number | null;
    costToMoveUp2PctUsd: number | null;
    costToMoveDown2PctUsd: number | null;
    spreadPct: number | null;
    lastTradedAt: string | null;
  }[];
  solanaTokens: {
    coinId: string;
    name: string;
    issuer: string | null;
    mint: string;
    pools: number;
    reserveUsd: number;
    volume24hUsd: number;
    topPools: SolanaPool[];
  }[];
  attribution: string;
  fetchedAt: string;
};

function totals(rows: RwaTicker[]): DepthTotals {
  const withDepth = rows.filter((t) => t.cost_to_move_up_usd !== null && t.cost_to_move_down_usd !== null);
  const sum = (xs: (number | null | undefined)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);
  return {
    markets: rows.length,
    marketsWithDepth: withDepth.length,
    costToMoveUp2PctUsd: sum(withDepth.map((t) => t.cost_to_move_up_usd)),
    costToMoveDown2PctUsd: sum(withDepth.map((t) => t.cost_to_move_down_usd)),
    volume24hUsd: sum(rows.map((t) => t.converted_volume?.usd)),
  };
}

/** Null when Coingecko has no RWA with this id. */
export async function getLiquidity(rwaId: string): Promise<LiquidityResponse | null> {
  const [rwa, tickers] = await Promise.all([getRwa(rwaId), getRwaTickers(rwaId)]);
  if (!rwa || !tickers) return null;

  const solanaTokens = rwa.tokens.flatMap((t) => {
    const mint = t.platforms.solana?.trim();
    return mint ? [{ token: t, mint }] : [];
  });
  // Coingecko upper-cases DEX addresses in tickers, so compare mints case-insensitively.
  const solanaMints = new Set(solanaTokens.map((t) => t.mint.toUpperCase()));

  const usable = tickers.filter((t) => !t.is_anomaly && !t.is_stale);
  const onSolana = (t: RwaTicker) => solanaMints.has(t.base.toUpperCase());
  // DEX tickers carry addresses as base/target; show coin ids there instead.
  const isAddress = (s: string) => s.length > 20;
  const pair = (t: RwaTicker) =>
    `${isAddress(t.base) ? t.coin_id : t.base}/${isAddress(t.target) ? (t.target_coin_id ?? t.target) : t.target}`;

  const pools = await Promise.all(solanaTokens.map(({ mint }) => getSolanaTokenPools(mint)));

  return {
    rwa: { id: rwa.id, symbol: rwa.symbol, name: rwa.name },
    all: totals(usable),
    solana: totals(usable.filter(onSolana)),
    excluded: {
      anomalous: tickers.filter((t) => t.is_anomaly).length,
      stale: tickers.filter((t) => !t.is_anomaly && t.is_stale).length,
    },
    topMarkets: [...usable]
      .sort((a, b) => (b.converted_volume?.usd ?? 0) - (a.converted_volume?.usd ?? 0))
      .slice(0, 15)
      .map((t) => ({
        market: t.market.name,
        pair: pair(t),
        token: t.coin_id,
        onSolana: onSolana(t),
        volume24hUsd: t.converted_volume?.usd ?? null,
        costToMoveUp2PctUsd: t.cost_to_move_up_usd,
        costToMoveDown2PctUsd: t.cost_to_move_down_usd,
        spreadPct: t.bid_ask_spread_percentage,
        lastTradedAt: t.last_traded_at,
      })),
    solanaTokens: solanaTokens.map(({ token, mint }, i) => ({
      coinId: token.id,
      name: token.name,
      issuer: token.issuer_details?.name ?? null,
      mint,
      pools: pools[i].length,
      reserveUsd: pools[i].reduce((a, p) => a + (p.reserveUsd ?? 0), 0),
      volume24hUsd: pools[i].reduce((a, p) => a + (p.volume24hUsd ?? 0), 0),
      topPools: pools[i].slice(0, 5),
    })),
    attribution: COINGECKO_ATTRIBUTION,
    fetchedAt: new Date().toISOString(),
  };
}
