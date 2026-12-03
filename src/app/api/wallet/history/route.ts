import type { NextRequest } from "next/server";

import { looksLikeSolanaAddress } from "@/lib/addresses";
import { rateLimit } from "@/lib/rate-limit";
import { getWalletHistory } from "@/lib/wallet-history";

/**
 * GET /api/wallet/history?owner=<address>
 * The wallet's history in listed tokenised stocks and ETFs, rebuilt from
 * onchain transactions: per-asset and total cost basis (average cost),
 * realised and unrealised PnL, ROI, first buy, a daily value series, and
 * coverage (transactions read, date range, limit, what was skipped).
 * Cached per owner for 5 minutes.
 */
export async function GET(request: NextRequest) {
  // A cold request reads up to 1,000 transactions (10 RPC calls) plus CoinGecko prices.
  const limited = rateLimit(request, "wallet-history", 6);
  if (limited) return limited;
  const owner = request.nextUrl.searchParams.get("owner");
  if (!looksLikeSolanaAddress(owner)) {
    return Response.json({ error: "Pass a Solana wallet address as ?owner=." }, { status: 400 });
  }

  try {
    const body = await getWalletHistory(owner);
    return Response.json(body, { headers: { "cache-control": "private, max-age=60" } });
  } catch (error) {
    // Errors from inside "use cache" lose their class in production builds; log and answer generically.
    console.error("GET /api/wallet/history failed:", error instanceof Error ? error.message : error);
    return Response.json(
      { error: "Could not rebuild this wallet's history right now. Try again shortly." },
      { status: 502 },
    );
  }
}
