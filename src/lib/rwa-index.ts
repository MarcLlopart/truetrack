/**
 * Index of every Solana token of every stock and ETF RWA on Coingecko:
 * token id, mint, issuer and the RWA it belongs to. No prices.
 *
 * Building it live takes one /rwas/{id} call per RWA (about 1,100), at least
 * 2.4 minutes on the Analyst plan's 500 calls/min. So requests never wait for
 * it: they get the live index once one has been built in this process, and
 * until then the snapshot in src/data/rwa-solana-index.json (Coingecko data,
 * dated; refresh it with `npm run data:rwa-index`). Tokens newer than the
 * snapshot still appear through the category fallback in coingecko.ts.
 *
 * Server-side only (it is given the Coingecko fetcher, which holds the key).
 * It has no Next.js imports so scripts can use it too.
 */
import snapshotFile from "../data/rwa-solana-index.json";
import type { AssetKind } from "./types";

if (typeof window !== "undefined") throw new Error("rwa-index is server-only");

/** A Solana token of a stock or ETF RWA. */
export interface SolanaRwaToken {
  coinId: string;
  symbol: string;
  name: string;
  mint: string;
  issuer: string | null;
  issuerId: string | null;
  kind: AssetKind;
  rwa: { id: string; symbol: string; name: string };
}

export interface SolanaRwaIndex {
  tokens: SolanaRwaToken[];
  /** RWAs whose detail failed in the build (their tokens may be missing). */
  failed: string[];
  /** When the index was built, ISO 8601. */
  builtAt: string;
  source: "live" | "snapshot";
}

/** GET a Coingecko API path (with retries and rate limiting) and parse JSON. */
export type CoingeckoGet = <T>(path: string, params?: Record<string, string | number | boolean>) => Promise<T>;

type MarketRow = { id: string; symbol: string; name: string };
type DetailToken = {
  id: string;
  symbol: string;
  name: string;
  platforms?: Record<string, string | null> | null;
  issuer_details?: { id: string; name: string } | null;
};

const PER_PAGE = 250;

export type BuildOptions = {
  /** Parallel /rwas/{id} requests (default 8). */
  concurrency?: number;
  /** Extra pause after each /rwas/{id} request, per worker (default 0). */
  pauseMs?: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Build the index from the live API. About 1,100 calls. */
export async function buildSolanaRwaIndex(get: CoingeckoGet, opts: BuildOptions = {}): Promise<SolanaRwaIndex> {
  const concurrency = opts.concurrency ?? 8;
  const pauseMs = opts.pauseMs ?? 0;
  const rwas: { row: MarketRow; kind: AssetKind }[] = [];
  // ETFs first: a token listed under two RWAs keeps the first.
  for (const kind of ["etf", "stock"] as const) {
    for (let page = 1; page <= 20; page++) {
      const batch = await get<MarketRow[]>("/rwas/markets", {
        vs_currency: "usd",
        asset_type: kind,
        per_page: PER_PAGE,
        page,
      });
      rwas.push(...batch.map((row) => ({ row, kind })));
      if (batch.length < PER_PAGE) break;
    }
  }

  const details: ({ tokens?: DetailToken[] } | null | undefined)[] = new Array(rwas.length);
  const failed: string[] = [];
  let next = 0;
  const worker = async () => {
    while (next < rwas.length) {
      const i = next++;
      try {
        details[i] = await get<{ tokens?: DetailToken[] }>(`/rwas/${encodeURIComponent(rwas[i].row.id)}`, {
          tokens: true,
        });
      } catch {
        failed.push(rwas[i].row.id);
      }
      if (pauseMs) await sleep(pauseMs);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));

  // One slower second pass for failures (usually 429s when the key is shared).
  for (const id of failed.splice(0)) {
    const i = rwas.findIndex((r) => r.row.id === id);
    await new Promise((r) => setTimeout(r, 2_000));
    try {
      details[i] = await get<{ tokens?: DetailToken[] }>(`/rwas/${encodeURIComponent(id)}`, { tokens: true });
    } catch {
      failed.push(id);
    }
  }

  const seen = new Set<string>();
  const tokens: SolanaRwaToken[] = [];
  rwas.forEach(({ row, kind }, i) => {
    for (const token of details[i]?.tokens ?? []) {
      const mint = token.platforms?.solana?.trim();
      if (!mint || seen.has(token.id)) continue;
      seen.add(token.id);
      tokens.push({
        coinId: token.id,
        symbol: token.symbol,
        name: token.name,
        mint,
        issuer: token.issuer_details?.name ?? null,
        issuerId: token.issuer_details?.id ?? null,
        kind,
        rwa: { id: row.id, symbol: row.symbol, name: row.name },
      });
    }
  });
  return { tokens, failed, builtAt: new Date().toISOString(), source: "live" };
}

// ---------------------------------------------------------------------------
// Live index with snapshot fallback
// ---------------------------------------------------------------------------

/** Rebuild the live index at most this often (RWA token lists change rarely). */
const LIVE_REFRESH_MS = 12 * 3600_000;
/** After a failed build, wait this long before trying again. */
const RETRY_AFTER_FAILURE_MS = 15 * 60_000;
/**
 * The background build shares the Coingecko key with live requests, and with
 * every other server process using the same key (dev servers, previews). At
 * full speed several builds at once exceed the Analyst plan's 500 calls/min
 * and push live requests into 429 backoff for minutes. So it starts a minute
 * after the first request and runs one call every ~0.5 s (about 120/min,
 * roughly 9 minutes); nobody waits for it, the snapshot serves meanwhile.
 */
const BACKGROUND_START_DELAY_MS = 60_000;
const BACKGROUND_BUILD: BuildOptions = { concurrency: 1, pauseMs: 400 };

const snapshot: SolanaRwaIndex = {
  tokens: (snapshotFile as { tokens: SolanaRwaToken[] }).tokens,
  failed: [],
  builtAt: (snapshotFile as { generatedAt: string }).generatedAt,
  source: "snapshot",
};

/**
 * Serverless functions and Cloudflare Workers are frozen or killed after the
 * response (Workers have no waitUntil here), so a background build would never
 * finish and each new instance would restart it: they use the snapshot.
 * Refresh it there with `npm run data:rwa-index` and a redeploy.
 */
const onCloudflareWorkers = typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
const canBuildInBackground =
  !process.env.VERCEL && !process.env.AWS_LAMBDA_FUNCTION_NAME && !process.env.NETLIFY && !onCloudflareWorkers;

// On globalThis so it survives module reloads in dev and is shared across route bundles.
type State = { live: SolanaRwaIndex | null; building: boolean; nextAttempt: number };
const STATE_KEY = Symbol.for("truetrack.rwaIndex");
const g = globalThis as typeof globalThis & { [STATE_KEY]?: State };
const state: State = (g[STATE_KEY] ??= { live: null, building: false, nextAttempt: 0 });

/** Fill in tokens of RWAs whose detail failed from the snapshot. */
function withSnapshotFor(failed: string[], index: SolanaRwaIndex): SolanaRwaIndex {
  if (!failed.length) return index;
  const missing = new Set(failed);
  const have = new Set(index.tokens.map((t) => t.coinId));
  const extra = snapshot.tokens.filter((t) => missing.has(t.rwa.id) && !have.has(t.coinId));
  return { ...index, tokens: [...index.tokens, ...extra] };
}

/**
 * The current index, without waiting: the live one when built, else the
 * snapshot. Starts a background build when due (long-running servers only).
 */
export function getSolanaRwaIndex(get: CoingeckoGet): SolanaRwaIndex {
  const now = Date.now();
  const due = !state.live || now - Date.parse(state.live.builtAt) > LIVE_REFRESH_MS;
  if (canBuildInBackground && due && !state.building && now >= state.nextAttempt) {
    state.building = true;
    const started = Date.now();
    sleep(BACKGROUND_START_DELAY_MS)
      .then(() => buildSolanaRwaIndex(get, BACKGROUND_BUILD))
      .then((index) => {
        state.live = withSnapshotFor(index.failed, index);
        console.info(
          `RWA index: live index built, ${index.tokens.length} Solana tokens in ${Math.round((Date.now() - started) / 1000)} s`,
        );
        if (index.failed.length) {
          console.warn(`RWA index: ${index.failed.length} RWA details failed; used the snapshot for them`);
        }
      })
      .catch((error) => {
        state.nextAttempt = Date.now() + RETRY_AFTER_FAILURE_MS;
        console.error("RWA index build failed; still serving the snapshot:", error);
      })
      .finally(() => {
        state.building = false;
      });
  }
  return state.live ?? snapshot;
}
