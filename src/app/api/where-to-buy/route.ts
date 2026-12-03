import type { NextRequest } from "next/server";

import { looksLikeSolanaAddress, solscanTokenUrl } from "@/lib/addresses";
import { COINGECKO_ATTRIBUTION, getCoinVenues } from "@/lib/coingecko";
import type { Venue, WhereToBuyResponse } from "@/lib/api-types";
import { issuerInfo } from "@/lib/issuers";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/where-to-buy?id=<coingecko id>&mint=<mint>&issuer=<issuer>&symbol=<symbol>
 * Trade links from Coingecko /coins/{id}/tickers plus the issuer's own page.
 */
export async function GET(request: NextRequest) {
  const limited = rateLimit(request, "coingecko", 60);
  if (limited) return limited;
  const params = request.nextUrl.searchParams;
  const id = params.get("id");
  const mint = params.get("mint");
  const symbol = params.get("symbol") ?? "";
  if (!id || !/^[a-z0-9-]+$/.test(id) || !looksLikeSolanaAddress(mint)) {
    return Response.json({ error: "Pass ?id=<coingecko id>&mint=<mint>." }, { status: 400 });
  }

  const info = issuerInfo(params.get("issuer"));
  let venues: Venue[] = [];
  try {
    // Only a listed asset with its own mint: no arbitrary coins on the Coingecko key,
    // and no cache entry per made-up id/mint pair.
    if ((await knownAssets()).mintById.get(id) !== mint) {
      return Response.json({ error: "Not a listed tokenised asset." }, { status: 404 });
    }
    venues = await getCoinVenues(id, mint);
  } catch (error) {
    console.error("GET /api/where-to-buy failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not load trading venues from Coingecko." }, { status: 502 });
  }

  const body: WhereToBuyResponse = {
    id,
    mint,
    issuer: info && {
      name: info.name,
      url: info.url,
      assetUrl: info.assetUrl?.(symbol) ?? null,
      restrictions: info.restrictions,
      restrictionsSource: info.restrictionsSource,
    },
    venues,
    solscanUrl: solscanTokenUrl(mint),
    coingeckoUrl: `https://www.coingecko.com/en/coins/${id}`,
    attribution: COINGECKO_ATTRIBUTION,
  };
  return Response.json(body, { headers: { "cache-control": "public, s-maxage=600, stale-while-revalidate=1200" } });
}
