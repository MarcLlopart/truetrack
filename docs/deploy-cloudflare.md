# Deploying truetrack to Cloudflare Workers

truetrack runs on Cloudflare Workers through [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare) (OpenNext), version 1.20.19 with Next.js 16.4.6 and wrangler 4.170.0. Do not deploy publicly until the blocker below is resolved.

## Status (tested 10 Dec 2026, locally with `npm run preview` on workerd)

**Works on Workers:**
- Every API route: assets, calendar, history, sim-history, templates, explain, drift, liquidity, trades, where-to-buy, wallet holdings and history, swap order and execute, and the RPC proxy, which still rejects cross-site calls.
- The share images (`/story/opengraph-image`, `/story/<date>/opengraph-image`, the Blink icon), all through `next/og`.
- The Blinks (`/actions.json`, `/api/actions/*`), with `Access-Control-Allow-Origin: *` and the action headers. A POST from an unfunded wallet returns a 422 message and no transaction.
- The external services: yahoo-finance2, Alpaca, Helius, Jupiter and CoinGecko.
- The `"use cache"` caches, stored in R2. A first `/api/templates` call takes 7.5 s; repeats take 6 ms.
- `/simulate` and `/wallet`.

**Blocker: Cache Components (`cacheComponents: true`):**
- **The affected pages:** `/`, `/markets`, `/asset/[id]`, `/story`, `/story/[date]` and `/calendar` partially prerender a shell and stream dynamic sections into it.
- **The failure on Workers:** those dynamic sections fail to render on the server (React error #419, one recurring error digest). Visitors get the shell with loading skeletons instead of today's movers, the story and the footer credits.
- **Not an app bug:** `next start` on Node renders the same build without errors.
- **Upstream:** this is OpenNext issue [#1369](https://github.com/opennextjs/opennextjs-cloudflare/issues/1369). OpenNext prints "Cache Components are not fully supported on Cloudflare yet" at build ([#1318](https://github.com/opennextjs/opennextjs-cloudflare/pull/1318)).
- **Disabling the incremental cache** (`dangerous.disableIncrementalCache`) makes those pages return 500 instead.

**Ways forward (a decision for Marc):**
1. **Wait for OpenNext support** (#1318 and #1369), then rebuild and re-test with `npm run preview`. The config here is ready. Until then, stay on Vercel.
2. **Turn Cache Components off.** In Next 16, `"use cache"` only works with `cacheComponents`, so all 25 `"use cache"`/`cacheLife` uses in 11 files would move to `unstable_cache(fn, keys, { revalidate })` with the same lifetimes. The pages then render on each request, with no partial-prerender shell, and stream their `<Suspense>` sections as now. Data stays cached in R2.
   - You lose instant static shells and partial prefetching on navigation; pages wait for their first data.
   - You also lose Next's instant-navigation checks in development.
   - Effort: about a day across the data, story and simulator files.
   - Verified: with `cacheComponents: false` the build fails only on those `"use cache"` lines.
3. **vinext** (Cloudflare's Next-on-Vite) has limited `"use cache"` and Cache Components support too ([announcement](https://blog.cloudflare.com/vinext-nextjs-on-vite)), so it doesn't avoid the problem.

## Files

| File | What it does |
| --- | --- |
| `wrangler.jsonc` | Worker `truetrack`, `nodejs_compat` and `global_fetch_strictly_public`, static assets, the R2 incremental cache (`NEXT_INC_CACHE_R2_BUCKET` → bucket `truetrack-next-cache`), the Durable Object revalidation queue (`NEXT_CACHE_DO_QUEUE`), the self-reference service, and observability. |
| `open-next.config.ts` | R2 incremental cache and DO queue. No tag cache: the app never calls `revalidateTag` or `revalidatePath`. |
| `scripts/cf-strip-env.mjs` | Runs before `deploy` and `upload`. OpenNext copies `.env` and `.env.local` values into `.open-next/cloudflare/next-env.mjs`; this removes every non-`NEXT_PUBLIC_` value, so secrets go only to Cloudflare secrets. |
| `package.json` scripts | `preview` (build, then run locally on workerd), `deploy` (build, strip, deploy), `upload` (build, strip, new version without promoting), `cf:build`, `cf-typegen`. |

## Size and plan

The Worker is about 6.2 MB gzipped, over the Free plan's 3 MB limit, so it needs **Workers Paid** ($5/month, 10 MB limit). R2 and Durable Objects are within that plan's included usage at this scale.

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

Run these once the blocker is resolved (option 1 or 2 above). From the repo root:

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
