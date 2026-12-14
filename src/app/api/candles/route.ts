import type { NextRequest } from "next/server";

import { getTokenCandles } from "@/lib/coingecko";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

export async function GET(request: NextRequest) {
  const limited = rateLimit(request, "coingecko", 60);
  if (limited) return limited;
  const id = request.nextUrl.searchParams.get("id");
  if (!id || id.length > 150) return Response.json({ error: "Invalid token" }, { status: 400 });
  try {
    if (!(await knownAssets()).ids.has(id)) return Response.json({ error: "Unknown token" }, { status: 404 });
    return Response.json(await getTokenCandles(id), {
      headers: { "cache-control": "public, s-maxage=900, stale-while-revalidate=900" },
    });
  } catch (error) {
    console.warn("Candle data unavailable", error instanceof Error ? error.message : "unknown error");
    return Response.json({ error: "Candle history unavailable" }, { status: 502 });
  }
}
