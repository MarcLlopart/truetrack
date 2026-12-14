# Deploying truetrack to Cloudflare Workers

truetrack runs on Cloudflare Workers through [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare) (OpenNext), version 1.20.19 with Next.js 16.4.6 and wrangler 4.170.0. It is ready to deploy; the steps are under "Commands for Marc".

## How it is set up for Workers

**Cache Components are off** (`next.config.ts`):
- **Why:** OpenNext doesn't fully support them yet ([#1318](https://github.com/opennextjs/opennextjs-cloudflare/pull/1318)). With them on, the partially prerendered pages lost their streamed sections on Workers (React #419, [#1369](https://github.com/opennextjs/opennextjs-cloudflare/issues/1369)) and showed loading skeletons.
- **What replaced them:** the 24 cached data functions that used `"use cache"` + `cacheLife` now go through `cached()` in `src/lib/cache.ts`. It is Next's `unstable_cache`, keyed on the function name and its arguments, with the same `revalidate` times as before. Entries are stored in OpenNext's incremental cache in R2, so they are shared by all isolates and survive restarts and deploys.
- **How pages render:** the data pages (`/`, `/markets`, `/asset/[id]`, `/story`, `/story/[date]`, `/calendar`) render on each request and stream their `<Suspense>` sections. `/simulate` and `/wallet` are static and load their data in the browser.
- **What was given up:** instant prerendered shells and partial prefetching on navigation, plus Next's instant-navigation checks in development. Pages now wait for their (cached) data, which is milliseconds once warm.
- **Cached functions must return plain JSON data** (no Map, Set, Date or class instances), because results are stored as JSON. Bump `CACHE_VERSION` in `src/lib/cache.ts` when a cached function's return shape changes.

## Status (tested 14 Dec 2026 with `npm run preview` on workerd, compared with `next start`)

- **Pages:** all render fully on Workers, with no failed boundaries and every streamed section completed. Sizes match `next start` within 0.5%.

  | Page | First request (empty cache) | Warm |
  | --- | --- | --- |
  | `/` | ~16 s (fills the shared data cache; same on `next start`) | ~20 ms |
  | `/asset/[id]` | ~1.7 s | ~20 ms |
  | `/markets`, `/story`, `/calendar` | ~10–30 ms | ~10–30 ms |

  After a restart with the cache already in R2: `/` 0.3 s, `/asset/[id]` 0.16 s, `/api/templates` 0.04 s.
- **API routes:** every one works (assets, calendar, history, sim-history, templates, explain, drift, liquidity, trades, where-to-buy, wallet holdings and history, swap order and execute), and the RPC proxy still rejects cross-site calls.
- **Share images:** `/story/opengraph-image`, `/story/<date>/opengraph-image` and the Blink icon all return 200 PNG (`next/og`).
- **Blinks:** `/actions.json` and `/api/actions/*` work with `Access-Control-Allow-Origin: *` and the action headers. An unfunded POST returns 422 and no transaction.
- **External services:** yahoo-finance2, Alpaca, Helius, Jupiter and CoinGecko all work.

## Files

| File | What it does |
| --- | --- |
| `wrangler.jsonc` | Worker `truetrack`, `nodejs_compat` and `global_fetch_strictly_public`, static assets, the R2 incremental cache (`NEXT_INC_CACHE_R2_BUCKET` → bucket `truetrack-next-cache`), the Durable Object revalidation queue (`NEXT_CACHE_DO_QUEUE`), the self-reference service, and observability. |
| `open-next.config.ts` | R2 incremental cache and DO queue. No tag cache: the app never calls `revalidateTag` or `revalidatePath`. |
| `scripts/cf-strip-env.mjs` | Runs before `deploy` and `upload`. OpenNext copies `.env` and `.env.local` values into `.open-next/cloudflare/next-env.mjs`; this removes every non-`NEXT_PUBLIC_` value, so secrets go only to Cloudflare secrets. |
| `package.json` scripts | `preview` (build, then run locally on workerd), `deploy` (build, strip, deploy), `upload` (build, strip, new version without promoting), `cf:build`, `cf-typegen`. |

## Size and plan

The Worker is about 5.7 MB gzipped, over the Free plan's 3 MB limit, so it needs **Workers Paid** ($5/month, 10 MB limit). R2 and Durable Objects are within that plan's included usage at this scale.

## Environment variables

| Name | Kind | Where |
| --- | --- | --- |
| `COINGECKO_API_KEY` | secret | `wrangler secret put` |
| `SOLANA_RPC_URL` | secret (contains the Helius key) | `wrangler secret put` |
| `JUPITER_API_KEY` | secret | `wrangler secret put` |
| `ALPACA_API_KEY_ID` | secret | `wrangler secret put` |
| `ALPACA_API_SECRET_KEY` | secret | `wrangler secret put` |
| `FRED_API_KEY` (optional: CPI, jobs and PPI dates) | secret | `wrangler secret put` |
| `ALPACA_TRADING_BASE_URL` (optional) | var | `vars` in `wrangler.jsonc`, if not the paper default |
| `NEXT_PUBLIC_PRIVY_APP_ID` | public, **build time** | `.env.local` (or `.env.production`) when running `npm run deploy` |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | public, **build time** | same as above |
| `NEXTJS_ENV` | var | already `production` in `wrangler.jsonc` |

`NEXT_PUBLIC_*` values are baked into the browser bundle at build, so they must be present on the machine that runs the build. Cloudflare secrets take priority over anything left in the bundle.

## Rate limits on Cloudflare

The per-IP limits in `src/lib/rate-limit.ts` stay as a first line. They now key on `CF-Connecting-IP`, which clients can't spoof on Cloudflare, but they count per isolate.

For a shared limit, add a **WAF rate limiting rule** in the dashboard (Security → WAF → Rate limiting rules); no code change is needed:
- **Matching:** URI path starts with `/api/` and does not start with `/api/actions/`.
- **Counting:** per IP, 100 requests per 10 seconds.
- **Action:** block for 10 seconds.

Blink clients such as dial.to call `/api/actions/*` from shared server IPs, so leave them out, or give them a much higher threshold. The Free plan includes one such rule.

Cloudflare's Workers Rate Limiting binding was not used: it makes the limiter asynchronous, which means changing 20 route handlers.

## Refreshing the RWA token index

On Workers the index is not rebuilt in the background. The data pane disabled that, because a request can't keep work running after it responds. Workers serve the snapshot in `src/data/rwa-solana-index.json`; newer tokens still appear through the category fallback, without an RWA id. To refresh (option A), for example weekly or before a demo:

```sh
npm run data:rwa-index      # ~2.5 min, ~1,100 CoinGecko calls; refuses to write a partial file
git add src/data/rwa-solana-index.json && git commit -m "Refresh RWA index"
npm run deploy
```

## Commands for Marc

From the repo root:

```sh
# 1. Log in to Cloudflare (opens a browser)
npx wrangler login

# 2. Create the R2 bucket for the Next.js cache (R2 must be enabled on the account)
npx wrangler r2 bucket create truetrack-next-cache

# 3. Set the secrets (each prompts for the value; nothing is echoed or stored in the repo)
npx wrangler secret put COINGECKO_API_KEY
npx wrangler secret put SOLANA_RPC_URL
npx wrangler secret put JUPITER_API_KEY
npx wrangler secret put ALPACA_API_KEY_ID
npx wrangler secret put ALPACA_API_SECRET_KEY
# optional: npx wrangler secret put FRED_API_KEY

# 4. Test locally in the Workers runtime first
npm run preview                 # http://localhost:8787

# 5. Upload a version without making it live, check it, then deploy
npm run upload                  # prints a preview URL for the new version
npm run deploy                  # makes it live at https://truetrack.<account>.workers.dev
```

After the first deploy:
- **Privy:** add the Worker's URL (and any custom domain) to the allowed origins in the Privy dashboard. Otherwise the wallet modal is blocked: "frame-ancestors" errors and "Loading wallet…" forever.
- **WalletConnect:** add the same URL to the project's allowed domains in WalletConnect Cloud.
- **Custom domain:** add it in the Workers dashboard (Settings → Domains & Routes).
- **WAF rule:** add the rate limiting rule described above.
