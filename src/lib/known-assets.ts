import "server-only";

import { getSolanaRwaTokens, getSolanaTokenizedAssets } from "./coingecko";

/**
 * The tokenised stocks and ETFs the app lists. API routes accept only these
 * ids, mints and RWA ids, so a stranger can't use them to fetch arbitrary
 * coins on the Coingecko key, or fill the cache with one entry per made-up id.
 *
 * Built from the RWA token index (live, else the snapshot in src/data), which
 * needs no network call, so the check is instant even on a cold server. Tokens
 * only the category fallback knows (e.g. "SHEIN xStock", not linked to an RWA)
 * are merged in once getSolanaTokenizedAssets() has run, and re-read hourly;
 * it runs in the background and is never awaited.
 */

type Known = {
  ids: Set<string>;
  mints: Set<string>;
  rwaIds: Set<string>;
  mintById: Map<string, string>;
};

/** Re-read the full asset list this often, so category-only tokens listed after startup are accepted. */
const EXTRA_REFRESH_MS = 60 * 60_000;

let extra: { ids: string[]; mints: [string, string][]; rwaIds: string[]; at: number } | null = null;
let extraLoading = false;

function loadExtra() {
  if (extraLoading || (extra && Date.now() - extra.at < EXTRA_REFRESH_MS)) return;
  extraLoading = true;
  getSolanaTokenizedAssets()
    .then((assets) => {
      extra = {
        ids: assets.map((a) => a.id),
        mints: assets.map((a) => [a.id, a.mint]),
        rwaIds: assets.flatMap((a) => (a.rwaId ? [a.rwaId] : [])),
        at: Date.now(),
      };
    })
    .catch((error) => console.warn("knownAssets: full asset list unavailable, using the RWA index only:", error))
    .finally(() => {
      extraLoading = false;
    });
}

export async function knownAssets(): Promise<Known> {
  const { tokens } = await getSolanaRwaTokens(); // index: no network
  const known: Known = {
    ids: new Set(tokens.map((t) => t.coinId)),
    mints: new Set(tokens.map((t) => t.mint)),
    rwaIds: new Set(tokens.map((t) => t.rwa.id)),
    mintById: new Map(tokens.map((t) => [t.coinId, t.mint])),
  };
  if (extra) {
    for (const id of extra.ids) known.ids.add(id);
    for (const [id, mint] of extra.mints) {
      known.mints.add(mint);
      if (!known.mintById.has(id)) known.mintById.set(id, mint);
    }
    for (const r of extra.rwaIds) known.rwaIds.add(r);
  }
  loadExtra(); // no-op unless missing or over an hour old; the previous list serves meanwhile
  return known;
}
