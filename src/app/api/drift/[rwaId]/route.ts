import type { NextRequest } from "next/server";
import { connection } from "next/server";

import { CoingeckoError } from "@/lib/coingecko";
import { getClosedMarketDrift, MAX_DRIFT_DAYS } from "@/lib/drift";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/drift/{rwaId}?days=30
 * Hourly tokenised price (Coingecko) next to the real price (Yahoo Finance),
 * each hour marked by US market session, with the gap where both exist.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/drift/[rwaId]">) {
  await connection();
  const limited = rateLimit(request, "coingecko", 60);
  if (limited) return limited;

  const { rwaId } = await ctx.params;
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(rwaId)) {
    return Response.json({ error: "Invalid RWA id" }, { status: 400 });
  }
  const daysParam = request.nextUrl.searchParams.get("days");
  const days = daysParam === null ? 30 : Number(daysParam);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DRIFT_DAYS) {
    return Response.json({ error: `days must be an integer from 1 to ${MAX_DRIFT_DAYS}` }, { status: 400 });
  }

  try {
    // Unknown ids would still cost a Coingecko chart call before the 404.
    if (!(await knownAssets()).rwaIds.has(rwaId)) {
      return Response.json({ error: `Unknown RWA id: ${rwaId}` }, { status: 404 });
    }
    const body = await getClosedMarketDrift(rwaId, days);
    if (!body) return Response.json({ error: `Unknown RWA id: ${rwaId}` }, { status: 404 });
    return Response.json(body, {
      headers: { "cache-control": "public, s-maxage=900, stale-while-revalidate=1800" },
    });
  } catch (error) {
    const status = error instanceof CoingeckoError && error.status === 429 ? 503 : 502;
    console.error(`GET /api/drift/${rwaId} failed:`, error);
    return Response.json({ error: "Could not load price data. Try again shortly." }, { status });
  }
}
