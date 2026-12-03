import type { ActionGetResponse, ActionPostResponse, LinkedAction } from "@solana/actions-spec";
import type { NextRequest } from "next/server";

import { actionError, actionJson, actionOptions, fmtPct } from "@/lib/actions";
import { rateLimit } from "@/lib/rate-limit";

import { getStory, type Story } from "../../../story/_data/story";

/**
 * Solana Action for today's daily story: the headline and biggest movers
 * (CoinGecko data), with a buy button for the most traded token of each mover.
 * Those buttons point at the asset Action, which builds the swap only when the
 * user presses one. "Read the story" opens /story.
 */

const BUY_USDC = 25;
const STORY_TIMEOUT_MS = 6000;

async function storyOrNull(): Promise<Story | null> {
  // A cold story build can take minutes; a Blink GET can't wait that long.
  return Promise.race([
    getStory().catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), STORY_TIMEOUT_MS)),
  ]);
}

export async function GET(request: NextRequest) {
  const limited = rateLimit(request, "actions-get", 120);
  if (limited) return actionError("Too many requests. Try again in a minute.", 429);

  const story = await storyOrNull();
  if (!story) return actionError("Today's story is still being prepared. Try again in a minute.", 503);

  const movers = [...story.gainers.slice(0, 2), ...story.losers.slice(0, 2)];
  const lines = movers.map((g) => {
    const c = g.lead.change24h;
    return `${g.name} ${c == null ? "" : fmtPct(c, 1)}`.trim();
  });
  const buttons: LinkedAction[] = movers.map((g) => ({
    type: "transaction",
    label: `Buy $${BUY_USDC} ${g.lead.symbol.toUpperCase()}`,
    href: `/api/actions/asset/${g.lead.id}?amount=${BUY_USDC}`,
  }));
  buttons.push({ type: "external-link", label: "Read the story", href: "/api/actions/story" });

  const body: ActionGetResponse = {
    type: "action",
    icon: `${request.nextUrl.origin}/story/opengraph-image`,
    title: `What moved: tokenised stocks on Solana, ${story.date}`,
    description: [
      story.headline,
      lines.length ? `Biggest 24h moves: ${lines.join(", ")}.` : "",
      `Data provided by CoinGecko, as of ${story.fetchedAt.slice(11, 16)} UTC. Buy buttons swap ${BUY_USDC} USDC via Jupiter for the most traded token of that stock; you sign in your wallet. Issuers restrict who may hold these tokens (many exclude U.S. persons): check before buying. Not investment advice.`,
    ]
      .filter(Boolean)
      .join(" "),
    label: "Read the story",
    links: { actions: buttons },
  };
  return actionJson(body, { headers: { "cache-control": "public, max-age=60, s-maxage=120" } });
}

export const OPTIONS = actionOptions;

/** "Read the story": an external link, no transaction. */
export function POST(request: NextRequest) {
  const limited = rateLimit(request, "actions-post", 30);
  if (limited) return actionError("Too many requests. Try again in a minute.", 429);
  const body: ActionPostResponse = { type: "external-link", externalLink: `${request.nextUrl.origin}/story` };
  return actionJson(body, { headers: { "cache-control": "no-store" } });
}
