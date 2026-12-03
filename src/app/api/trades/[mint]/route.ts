import { connection } from "next/server";

import { COINGECKO_ATTRIBUTION, getSolanaTokenTrades } from "@/lib/coingecko";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/trades/{mint}
 * Latest onchain trades (up to 300, past 24 hours) of a Solana token across
 * its DEX pools. Data: Coingecko onchain (GeckoTerminal).
 */
export async function GET(request: Request, ctx: RouteContext<"/api/trades/[mint]">) {
  await connection();
  const limited = rateLimit(request, "coingecko", 60);
  if (limited) return limited;

  const { mint } = await ctx.params;
  // Solana addresses are base58, 32-44 characters.
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
    return Response.json({ error: "Invalid Solana mint address" }, { status: 400 });
  }

  try {
    if (!(await knownAssets()).mints.has(mint)) {
      return Response.json({ error: "Not a listed tokenised asset mint" }, { status: 404 });
    }
    const trades = await getSolanaTokenTrades(mint);
    return Response.json(
      {
        mint,
        trades,
        count: trades.length,
        source: "coingecko",
        attribution: COINGECKO_ATTRIBUTION,
        fetchedAt: new Date().toISOString(),
      },
      { headers: { "cache-control": "public, s-maxage=60, stale-while-revalidate=120" } },
    );
  } catch (error) {
    console.error(`GET /api/trades/${mint} failed:`, error);
    return Response.json({ error: "Could not load data from Coingecko. Try again shortly." }, { status: 502 });
  }
}
