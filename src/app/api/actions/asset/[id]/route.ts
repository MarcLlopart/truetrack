import type { ActionGetResponse, ActionPostRequest, ActionPostResponse } from "@solana/actions-spec";
import type { NextRequest } from "next/server";

import {
  actionError,
  actionJson,
  actionOptions,
  fmtPct,
  fmtUsd,
  gapLine,
  getAssetBlinkData,
  type AssetBlinkData,
} from "@/lib/actions";
import { looksLikeSolanaAddress, USDC_DECIMALS, USDC_MINT } from "@/lib/addresses";
import { JupiterBusyError, JupiterError } from "@/lib/jupiter";
import { knownAssets } from "@/lib/known-assets";
import { buildSwapTransaction } from "@/lib/jupiter-build";
import { rateLimit, readTextLimited } from "@/lib/rate-limit";

/**
 * Solana Action for one tokenised asset: GET describes the token (CoinGecko
 * price, gap vs the real stock, issuer restrictions) with buy buttons; POST
 * returns an unsigned USDC → token swap for the wallet that asked, built with
 * Jupiter. A transaction is only ever built in answer to a POST naming the
 * user's own account, i.e. after they pressed a buy button.
 */

const PRESETS = [10, 25, 50];
const MIN_USDC = 1;
const MAX_USDC = 1000;
const SLIPPAGE_BPS = 100;
const ID_RE = /^[a-z0-9-]{1,120}$/;

const href = (id: string, amount: string) => `/api/actions/asset/${id}?amount=${amount}`;

function describe(d: AssetBlinkData): string {
  const m = d.market;
  const parts = [
    `${d.token.rwa.name} token by ${d.token.issuer ?? "an unidentified issuer"} on Solana.`,
    m?.price != null
      ? `Price ${fmtUsd(m.price)}${m.change24h != null ? ` (${fmtPct(m.change24h)} 24h)` : ""}, data provided by CoinGecko.`
      : "No CoinGecko price right now.",
    gapLine(d),
    d.issuer
      ? `Restrictions (${d.issuer.name}): ${d.issuer.restrictions}`
      : "Issuer restrictions unknown: check the issuer's terms before buying.",
    `Buying swaps USDC for the token through Jupiter at up to ${SLIPPAGE_BPS / 100}% slippage; your wallet shows the transaction and nothing moves until you sign. Not investment advice.`,
  ];
  return parts.join(" ");
}

export async function GET(request: NextRequest, ctx: RouteContext<"/api/actions/asset/[id]">) {
  const limited = rateLimit(request, "actions-get", 120);
  if (limited) return actionError("Too many requests. Try again in a minute.", 429);
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return actionError("Unknown asset.", 404);

  let data: AssetBlinkData | null;
  try {
    data = await getAssetBlinkData(id);
  } catch (error) {
    console.error("GET /api/actions/asset failed:", error instanceof Error ? error.message : error);
    return actionError("Couldn't reach CoinGecko. Try again shortly.", 502);
  }
  if (!data) return actionError("There is no tokenised stock or ETF on Solana with this id.", 404);

  const symbol = (data.market?.symbol ?? data.token.symbol).toUpperCase();
  const noPrice = data.market?.price == null;
  const body: ActionGetResponse = {
    type: "action",
    icon: `${request.nextUrl.origin}/api/actions/asset/${id}/icon`,
    title: `${data.market?.name ?? data.token.name} (${symbol}) · truetrack`,
    description: describe(data),
    label: `Buy ${symbol}`,
    disabled: noPrice,
    ...(noPrice ? { error: { message: "No live price for this token, so buying is off." } } : {}),
    links: {
      actions: [
        ...PRESETS.map((usd) => ({ type: "transaction" as const, label: `$${usd}`, href: href(id, String(usd)) })),
        {
          type: "transaction",
          label: `Buy ${symbol}`,
          href: href(id, "{amount}"),
          parameters: [
            {
              type: "number",
              name: "amount",
              label: `USDC amount (${MIN_USDC}–${MAX_USDC})`,
              required: true,
              min: MIN_USDC,
              max: MAX_USDC,
            },
          ],
        },
      ],
    },
  };
  return actionJson(body, { headers: { "cache-control": "public, max-age=30, s-maxage=60" } });
}

export const OPTIONS = actionOptions;

export async function POST(request: NextRequest, ctx: RouteContext<"/api/actions/asset/[id]">) {
  const limited = rateLimit(request, "actions-post", 30);
  if (limited) return actionError("Too many requests. Try again in a minute.", 429);
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return actionError("Unknown asset.", 404);

  const text = await readTextLimited(request, 4096);
  if (text === null) return actionError("Request too large.", 413);
  let body: ActionPostRequest | null = null;
  try {
    body = JSON.parse(text) as ActionPostRequest;
  } catch {
    // handled below
  }
  const account = body?.account;
  if (!looksLikeSolanaAddress(account)) return actionError("Missing or invalid account.");

  // The amount comes from the button's URL or, for the custom button, the form.
  const rawAmount = request.nextUrl.searchParams.get("amount") ?? body?.data?.["amount" as never];
  const amount = Number(typeof rawAmount === "string" ? rawAmount : NaN);
  if (!Number.isFinite(amount) || amount < MIN_USDC || amount > MAX_USDC) {
    return actionError(`Enter an amount between ${MIN_USDC} and ${MAX_USDC} USDC.`);
  }
  const baseUnits = Math.round(amount * 10 ** USDC_DECIMALS);

  let data: AssetBlinkData | null;
  try {
    data = await getAssetBlinkData(id);
  } catch {
    return actionError("Couldn't reach CoinGecko. Try again shortly.", 502);
  }
  if (!data) return actionError("There is no tokenised stock or ETF on Solana with this id.", 404);
  if (data.market?.price == null) return actionError("No live price for this token, so buying is off.");
  // The mint comes from our RWA index; check it against the listed assets too (no network call).
  if (!(await knownAssets()).mints.has(data.token.mint)) {
    return actionError("This token isn't in truetrack's asset list.", 404);
  }

  try {
    const swap = await buildSwapTransaction({
      inputMint: USDC_MINT,
      // From our own index, never from the request.
      outputMint: data.token.mint,
      amount: String(baseUnits),
      taker: account,
      slippageBps: SLIPPAGE_BPS,
    });
    if (swap.simulationError) {
      console.warn("Blink swap simulation failed:", swap.simulationError);
      return actionError(
        `This wallet can't make this swap right now. It needs at least ${amount} USDC plus a little SOL for fees.`,
        422,
      );
    }
    const symbol = (data.market?.symbol ?? data.token.symbol).toUpperCase();
    const response: ActionPostResponse = {
      type: "transaction",
      transaction: swap.transaction,
      message: `Swap ${amount} USDC for ${symbol} via Jupiter (${swap.route}). Your wallet shows the exact amounts; up to ${swap.slippageBps / 100}% slippage.`,
      links: {
        next: {
          type: "inline",
          action: {
            type: "completed",
            icon: `${request.nextUrl.origin}/api/actions/asset/${id}/icon`,
            title: `${symbol} swap sent`,
            description: `Your swap of ${amount} USDC for ${symbol} was sent. See your tokenised holdings on truetrack: ${request.nextUrl.origin}/wallet`,
            label: "Done",
          },
        },
      },
    };
    return actionJson(response, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("POST /api/actions/asset failed:", error instanceof Error ? error.message : error);
    if (error instanceof JupiterBusyError) return actionError(error.message, 503);
    const message =
      error instanceof JupiterError
        ? `Jupiter couldn't route this swap: ${error.message.slice(0, 200)}` // external text: keep it short
        : "Couldn't build the swap. Try again.";
    return actionError(message, 502);
  }
}
