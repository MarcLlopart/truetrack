import type { NextRequest } from "next/server";

import { looksLikeSolanaAddress, USDC_MINT } from "@/lib/addresses";
import { getOrder, JupiterBusyError, JupiterError } from "@/lib/jupiter";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";
import { getMintDecimals } from "@/lib/solana";

/**
 * GET /api/swap/order?inputMint=&outputMint=&amount=<base units>&taker=<wallet>
 * Proxies Jupiter Swap API v2 /order. With `taker` the response carries an
 * unsigned transaction for the user's wallet to review and sign; nothing is sent.
 */
export async function GET(request: NextRequest) {
  // Each quote spends JUPITER_API_KEY quota and an RPC call.
  const limited = rateLimit(request, "swap-order", 30);
  if (limited) return limited;
  const p = request.nextUrl.searchParams;
  const inputMint = p.get("inputMint");
  const outputMint = p.get("outputMint");
  const amount = p.get("amount") ?? "";
  const taker = p.get("taker") ?? undefined;
  if (
    !looksLikeSolanaAddress(inputMint) ||
    !looksLikeSolanaAddress(outputMint) ||
    !/^[1-9][0-9]{0,19}$/.test(amount) ||
    (taker !== undefined && !looksLikeSolanaAddress(taker))
  ) {
    return Response.json({ error: "Invalid swap parameters." }, { status: 400 });
  }

  try {
    // Only what the app offers: USDC into a listed tokenised asset. Anything else
    // would let strangers use our Jupiter key as a general-purpose quote API.
    if (inputMint !== USDC_MINT || !(await knownAssets()).mints.has(outputMint)) {
      return Response.json({ error: "Only USDC to a listed tokenised asset is supported." }, { status: 400 });
    }
    const [order, outputDecimals] = await Promise.all([
      getOrder({ inputMint, outputMint, amount, taker }),
      getMintDecimals(outputMint),
    ]);
    return Response.json({ ...order, outputDecimals }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("GET /api/swap/order failed:", error instanceof Error ? error.message : error);
    if (error instanceof JupiterBusyError) {
      return Response.json(
        { error: error.message },
        { status: 503, headers: { "retry-after": String(error.retryAfterSeconds) } },
      );
    }
    const message = error instanceof JupiterError ? error.message.slice(0, 200) : "Could not get a quote from Jupiter.";
    return Response.json({ error: message }, { status: 502 });
  }
}
