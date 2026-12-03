import { connection } from "next/server";

import { explainMover } from "@/lib/explain";
import { knownAssets } from "@/lib/known-assets";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/explain/{rwaId}: why a tokenised stock moved (sourced reasons only)
 * and what the user can do (facts and links, not advice). Cached ~5 minutes.
 */
export async function GET(request: Request, ctx: RouteContext<"/api/explain/[rwaId]">) {
  await connection();
  const limited = rateLimit(request, "explain", 60);
  if (limited) return limited;

  const { rwaId } = await ctx.params;
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(rwaId)) return Response.json({ error: "Invalid RWA id" }, { status: 400 });
  try {
    if (!(await knownAssets()).rwaIds.has(rwaId)) return Response.json({ error: `Unknown RWA id: ${rwaId}` }, { status: 404 });
    const body = await explainMover(rwaId);
    if (!body) return Response.json({ error: `Unknown RWA id: ${rwaId}` }, { status: 404 });
    return Response.json(body, { headers: { "cache-control": "public, s-maxage=120, stale-while-revalidate=300" } });
  } catch (error) {
    console.error(`GET /api/explain/${rwaId} failed:`, error instanceof Error ? error.message : error);
    return Response.json({ error: "Could not explain this move right now. Try again shortly." }, { status: 502 });
  }
}
