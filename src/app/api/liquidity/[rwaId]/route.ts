import { connection } from "next/server";

import { knownAssets } from "@/lib/known-assets";
import { getLiquidity } from "@/lib/liquidity";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/liquidity/{rwaId}
 * ±2% depth across every market of the RWA's tokens, the Solana share of it,
 * and the Solana DEX pools of each Solana token. Data: Coingecko.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/liquidity/[rwaId]">) {
  await connection();
  const limited = rateLimit(request, "coingecko", 60);
  if (limited) return limited;

  const { rwaId } = await ctx.params;
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(rwaId)) {
    return Response.json({ error: "Invalid RWA id" }, { status: 400 });
  }

  try {
    // Unknown ids would still cost Coingecko ticker calls before the 404.
    if (!(await knownAssets()).rwaIds.has(rwaId)) {
      return Response.json({ error: `Unknown RWA id: ${rwaId}` }, { status: 404 });
    }
    const body = await getLiquidity(rwaId);
    if (!body) return Response.json({ error: `Unknown RWA id: ${rwaId}` }, { status: 404 });
    return Response.json(body, {
      headers: { "cache-control": "public, s-maxage=120, stale-while-revalidate=300" },
    });
  } catch (error) {
    console.error(`GET /api/liquidity/${rwaId} failed:`, error);
    return Response.json({ error: "Could not load data from Coingecko. Try again shortly." }, { status: 502 });
  }
}
