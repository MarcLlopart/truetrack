import type { NextRequest } from "next/server";
import { connection } from "next/server";

import { COINGECKO_ATTRIBUTION } from "@/lib/coingecko";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";
import {
  getSimHistories,
  STOCK_HISTORY_YEARS,
  TRACK_MAX_GAP_PCT,
  TRACK_MIN_WEEKLY_CORR,
  TRACK_MIN_WEEKS,
} from "@/lib/sim-history";

const MAX_IDS = 10;

/**
 * GET /api/sim-history?ids=a,b&mode=auto|token&days=365|180
 * Price history to fit the simulator on, per asset: the real stock's adjusted
 * daily closes (up to 10 years) when the token tracks it, else the token's own
 * CoinGecko prices. mode=token forces token prices for every asset.
 */
export async function GET(request: NextRequest) {
  await connection();
  const limited = rateLimit(request, "sim-history", 30);
  if (limited) return limited;

  const p = request.nextUrl.searchParams;
  const ids = [...new Set((p.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  const mode = p.get("mode") === "token" ? "token" : "auto";
  const days = p.get("days") === "180" ? 180 : 365;
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => /^[a-z0-9-]+$/.test(id))) {
    return Response.json({ error: `Pass 1 to ${MAX_IDS} CoinGecko ids as ?ids=.` }, { status: 400 });
  }
  try {
    const known = (await knownAssets()).ids;
    const unknown = ids.find((id) => !known.has(id));
    if (unknown) return Response.json({ error: `"${unknown}" is not a listed tokenised asset.` }, { status: 400 });
    const assets = await getSimHistories(ids, mode, days);
    const missing = ids.filter((id) => !assets.some((a) => a.id === id));
    if (missing.length) return Response.json({ error: `No price history for ${missing.join(", ")} right now.` }, { status: 502 });
    return Response.json(
      {
        mode,
        rule: {
          stockHistoryYears: STOCK_HISTORY_YEARS,
          maxGapPct: TRACK_MAX_GAP_PCT,
          minWeeklyCorr: TRACK_MIN_WEEKLY_CORR,
          minWeeks: TRACK_MIN_WEEKS,
        },
        assets,
        attribution: `${COINGECKO_ATTRIBUTION}; stock history: Yahoo Finance`,
      },
      { headers: { "cache-control": "public, s-maxage=3600, stale-while-revalidate=7200" } },
    );
  } catch (error) {
    console.error("GET /api/sim-history failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not load price history right now." }, { status: 502 });
  }
}
