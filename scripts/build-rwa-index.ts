/**
 * Rebuilds src/data/rwa-solana-index.json: every Solana token of every stock
 * and ETF RWA on Coingecko (token id, mint, issuer, RWA). No prices.
 * About 1,100 calls; takes 2-3 minutes on the Analyst key.
 *
 * Run: npm run data:rwa-index
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildSolanaRwaIndex, type CoingeckoGet } from "../src/lib/rwa-index";

const KEY = process.env.COINGECKO_API_KEY?.trim();
if (!KEY) {
  console.error("COINGECKO_API_KEY is not set (put it in .env.local). The public API is too rate-limited for ~1,100 calls.");
  process.exit(1);
}
const BASE = "https://pro-api.coingecko.com/api/v3";
const MIN_INTERVAL_MS = 130; // Analyst plan: 500 calls/min

let nextSlot = 0;
let calls = 0;
const get: CoingeckoGet = async <T,>(path: string, params: Record<string, string | number | boolean> = {}) => {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  for (let attempt = 0; ; attempt++) {
    const now = Date.now();
    const slot = Math.max(now, nextSlot);
    nextSlot = slot + MIN_INTERVAL_MS;
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
    const res = await fetch(url, { headers: { accept: "application/json", "x-cg-pro-api-key": KEY } });
    calls++;
    if (calls % 100 === 0) process.stdout.write(`  ${calls} calls\n`);
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await new Promise((r) => setTimeout(r, 2 ** attempt * 5_000));
      continue;
    }
    throw new Error(`Coingecko ${path} failed with HTTP ${res.status}`);
  }
};

async function main() {
  const started = Date.now();
  const index = await buildSolanaRwaIndex(get);
  if (index.failed.length) {
    // A partial snapshot would silently drop tokens: refuse to write it.
    console.error(`${index.failed.length} RWA details failed (${index.failed.slice(0, 10).join(", ")}); not writing.`);
    process.exit(1);
  }
  const tokens = [...index.tokens].sort((a, b) => a.coinId.localeCompare(b.coinId));
  // One token per line keeps diffs readable.
  const body =
    `{"generatedAt":${JSON.stringify(index.builtAt)},"source":"Coingecko /rwas/markets + /rwas/{id}?tokens=true","tokens":[\n` +
    tokens.map((t) => JSON.stringify(t)).join(",\n") +
    "\n]}\n";
  const file = join(import.meta.dirname, "../src/data/rwa-solana-index.json");
  writeFileSync(file, body);
  const rwas = new Set(tokens.map((t) => t.rwa.id)).size;
  console.log(
    `Wrote ${tokens.length} Solana tokens across ${rwas} RWAs to src/data/rwa-solana-index.json ` +
      `(${calls} calls, ${Math.round((Date.now() - started) / 1000)} s)`,
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
