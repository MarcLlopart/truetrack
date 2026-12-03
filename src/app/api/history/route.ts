import type { NextRequest } from "next/server";

import type { HistoryResponse } from "@/lib/api-types";
import { COINGECKO_ATTRIBUTION, getDailyPrices } from "@/lib/coingecko";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

const MAX_IDS = 10;
const ALLOWED_DAYS = new Set([90, 180, 365]);

/**
 * GET /api/history?ids=a,b,c&days=365
 * Daily USD closes per Coingecko coin id, for the portfolio simulator.
 */
export async function GET(request: NextRequest) {
  // Each request can fan out to 10 Coingecko calls.
  const limited = rateLimit(request, "history", 30);
  if (limited) return limited;
  const params = request.nextUrl.searchParams;
  const ids = [...new Set((params.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  const days = Number(params.get("days") ?? 365);
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => /^[a-z0-9-]+$/.test(id))) {
    return Response.json({ error: `Pass 1 to ${MAX_IDS} Coingecko ids as ?ids=.` }, { status: 400 });
  }
  if (!ALLOWED_DAYS.has(days)) {
    return Response.json({ error: "days must be 90, 180 or 365." }, { status: 400 });
  }

  try {
    // Only the listed tokenised assets: no arbitrary coins on the Coingecko key.
    const { ids: known } = await knownAssets();
    const unknown = ids.find((id) => !known.has(id));
    if (unknown) return Response.json({ error: `"${unknown}" is not a listed tokenised asset.` }, { status: 400 });
    const series = [];
    // Sequential: keeps within Coingecko's rate limit.
    for (const id of ids) {
      const points = await getDailyPrices(id, days);
      if (!points) return Response.json({ error: `Coingecko has no price history for "${id}".` }, { status: 400 });
      series.push({ id, points });
    }
    const body: HistoryResponse = {
      days,
      series,
      source: "Coingecko /coins/{id}/market_chart, vs_currency=usd, interval=daily",
      attribution: COINGECKO_ATTRIBUTION,
    };
    return Response.json(body, { headers: { "cache-control": "public, s-maxage=3600, stale-while-revalidate=7200" } });
  } catch (error) {
    console.error("GET /api/history failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not load price history from Coingecko." }, { status: 502 });
  }
}
