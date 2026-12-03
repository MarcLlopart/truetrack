import type { NextRequest } from "next/server";
import { connection } from "next/server";

import { explainMover, type Explanation } from "@/lib/explain";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

const MAX_IDS = 8;

/**
 * GET /api/explain?ids=rwa1,rwa2,…: explanations for up to 8 movers at once
 * (the movers list). Unknown ids are skipped and listed in `unknown`.
 */
export async function GET(request: NextRequest) {
  await connection();
  const limited = rateLimit(request, "explain-batch", 20);
  if (limited) return limited;

  const ids = [...new Set((request.nextUrl.searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(id))) {
    return Response.json({ error: `Pass 1 to ${MAX_IDS} RWA ids as ?ids=.` }, { status: 400 });
  }
  try {
    const known = (await knownAssets()).rwaIds;
    const wanted = ids.filter((id) => known.has(id));
    const results = await Promise.all(wanted.map((id) => explainMover(id).catch(() => null)));
    const explanations: Record<string, Explanation> = {};
    wanted.forEach((id, i) => {
      if (results[i]) explanations[id] = results[i];
    });
    return Response.json(
      { explanations, unknown: ids.filter((id) => !explanations[id]) },
      { headers: { "cache-control": "public, s-maxage=120, stale-while-revalidate=300" } },
    );
  } catch (error) {
    console.error("GET /api/explain failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not explain these moves right now. Try again shortly." }, { status: 502 });
  }
}
