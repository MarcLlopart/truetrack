import { connection } from "next/server";

import { COINGECKO_ATTRIBUTION } from "@/lib/coingecko";
import { rateLimit } from "@/lib/rate-limit";
import { getTemplates } from "@/lib/templates";

/**
 * GET /api/templates: rule-based starting portfolios for the simulator, built
 * from CoinGecko data (and Yahoo Finance market caps). Rebuilt at most hourly.
 * Not investment advice.
 */
export async function GET(request: Request) {
  // Render at request time so the build never depends on CoinGecko.
  await connection();
  const limited = rateLimit(request, "templates", 30);
  if (limited) return limited;

  try {
    const body = { ...(await getTemplates()), attribution: COINGECKO_ATTRIBUTION };
    return Response.json(body, { headers: { "cache-control": "public, s-maxage=600, stale-while-revalidate=3600" } });
  } catch (error) {
    console.error("GET /api/templates failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not build portfolio templates from CoinGecko data. Try again shortly." }, { status: 502 });
  }
}
