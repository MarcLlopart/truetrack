import { connection } from "next/server";

import { COINGECKO_ATTRIBUTION, CoingeckoError, getSolanaTokenizedAssets } from "@/lib/coingecko";
import type { AssetsResponse } from "@/lib/types";

/** GET /api/assets: tokenised stocks and ETFs on Solana, from Coingecko. */
export async function GET() {
  // Render at request time so the build never depends on Coingecko;
  // the Coingecko calls themselves are cached in src/lib/coingecko.ts.
  await connection();

  try {
    const assets = await getSolanaTokenizedAssets();
    const body: AssetsResponse = {
      assets,
      counts: {
        stock: assets.filter((a) => a.kind === "stock").length,
        etf: assets.filter((a) => a.kind === "etf").length,
      },
      source: "coingecko",
      attribution: COINGECKO_ATTRIBUTION,
      fetchedAt: new Date().toISOString(),
    };
    return Response.json(body, {
      headers: { "cache-control": "public, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch (error) {
    const status = error instanceof CoingeckoError && error.status === 429 ? 503 : 502;
    console.error("GET /api/assets failed:", error);
    return Response.json({ error: "Could not load data from Coingecko. Try again shortly." }, { status });
  }
}
