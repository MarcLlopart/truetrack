import type { NextRequest } from "next/server";

import { looksLikeSolanaAddress, USDC_MINT } from "@/lib/addresses";
import { COINGECKO_ATTRIBUTION, getSolanaTokenizedAssets } from "@/lib/coingecko";
import { rateLimit } from "@/lib/rate-limit";
import { getSolBalance, getWalletTokenBalances, SolanaRpcError, usingCustomRpc } from "@/lib/solana";
import type { WalletHolding, WalletHoldingsResponse } from "@/lib/api-types";

/**
 * GET /api/wallet/holdings?owner=<address>
 * Reads the wallet's SPL token accounts (Token and Token-2022) through the
 * server's RPC and matches mints against the tokenised assets from Coingecko.
 */
export async function GET(request: NextRequest) {
  // Each lookup is three calls on the (possibly keyed) Solana RPC.
  const limited = rateLimit(request, "holdings", 30);
  if (limited) return limited;
  const owner = request.nextUrl.searchParams.get("owner");
  if (!looksLikeSolanaAddress(owner)) {
    return Response.json({ error: "Pass a Solana wallet address as ?owner=." }, { status: 400 });
  }

  try {
    const [balances, sol, assets] = await Promise.all([
      getWalletTokenBalances(owner),
      getSolBalance(owner),
      getSolanaTokenizedAssets(),
    ]);
    const byMint = new Map(assets.map((a) => [a.mint, a]));
    const holdings: WalletHolding[] = [];
    let usdc = 0;
    let other = 0;
    for (const b of balances) {
      if (b.mint === USDC_MINT) {
        usdc = b.uiAmount;
        continue;
      }
      const asset = byMint.get(b.mint);
      if (!asset) {
        other++;
        continue;
      }
      holdings.push({
        asset,
        amount: b.uiAmount,
        valueUsd: asset.price == null ? null : b.uiAmount * asset.price,
        program: b.program,
      });
    }
    holdings.sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0));
    const body: WalletHoldingsResponse = {
      owner,
      holdings,
      totalValueUsd: holdings.reduce((s, h) => s + (h.valueUsd ?? 0), 0),
      usdc,
      sol,
      otherTokenCount: other,
      rpc: usingCustomRpc() ? "custom" : "public",
      attribution: COINGECKO_ATTRIBUTION,
      fetchedAt: new Date().toISOString(),
    };
    return Response.json(body, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    console.error("GET /api/wallet/holdings failed:", error instanceof Error ? error.message : error);
    const rateLimited = error instanceof SolanaRpcError && error.status === 429;
    return Response.json(
      {
        error: rateLimited
          ? "The Solana RPC is rate-limiting requests. Try again in a moment."
          : "Could not read this wallet right now. Try again shortly.",
      },
      { status: rateLimited ? 503 : 502 },
    );
  }
}
