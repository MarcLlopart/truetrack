# truetrack

**Do Solana's tokenised stocks really track the stocks they stand for? truetrack checks, explains what moved them and why, and lets you turn that into a portfolio you sign onchain.**

Live: **https://truetrack.markllopart.workers.dev**

Built for **Long Tail**, the Coingecko API × Superteam hackathon on Solana (Analytics, Data & Media track). Everything in this repository was built from 1 December 2026.

![Today: one token next to its share, with both returns, the price gap and both quote times](docs/screenshots/today.png)

| Asset page: token vs share price, other issuers, 7-day history | On a phone |
|---|---|
| ![Roblox (Backpack) asset page with the price check above the hourly history](docs/screenshots/asset-chart.png) | ![The same asset page at 390 px wide](docs/screenshots/asset-mobile.png) |

*Screenshots from a local build with live data on 14 December 2026, around 13:30 UTC (US pre-market). Data provided by CoinGecko; share prices from Yahoo Finance and Alpaca (IEX). No wallet connected.*

---

## Why

Tokenised stocks and ETFs (xStocks, Ondo, Backpack, Securitize and others) trade on Solana around the clock, while the real stocks trade only during US hours. A token can drift from its stock, be priced on a different basis, or have almost no liquidity behind it. Price feeds alone don't show that. truetrack puts the token next to the real stock and explains the difference.

## What it does

| | |
|---|---|
| **Today** | Leads with one liquid token next to its share: the token's 24h return, the share's return since its close, the price gap and both quote times, with a link to compare issuers. On a quiet day it leads with how many tokens stayed within 0.5%. Then what moved, the US session, sentiment built from real signals with its rule shown, and the S&P 500 and Nasdaq 100 moves. |
| **Token vs share price** | Each token's price against the share's (Alpaca IEX, Yahoo Finance fallback), how many tokens track within 0.5%, and which are furthest away. Tokens priced on a different basis (for example NFLXon at 10 shares after Netflix's split) are detected and show "price basis differs" instead of a misleading gap. |
| **Closed-market drift** | Hourly token prices against the real stock's sessions, so you can see what tokens did while Wall Street was shut. |
| **Why it moved** | For each mover, ranked reasons with their evidence: earnings and macro events, dated news (stale and recycled headlines are filtered out), the move against the market and its sector, and the session. If nothing explains it, it says so. Then factual "what you can do" points: what the gap means for buying now, the cheapest liquid token, the cost to move the price 2%, upcoming earnings. Not advice. |
| **Key dates** | Earnings (reported and upcoming), FOMC meetings, GDP and PCE, dividends, splits and market holidays, plus Investing.com's full economic calendar. |
| **Markets and asset pages** | Every tokenised stock and ETF on Solana, grouped by the real stock across issuers, with liquidity, recent Solana trades, where to buy and each issuer's stated restrictions. |
| **Wallet** | One-click connect from any page. Holdings, plus performance rebuilt from the wallet's onchain history: cost basis, realised and unrealised PnL, ROI, a value chart and every trade with a Solscan link. Deposits into the embedded wallet. |
| **Simulator** | Pick assets or start from a rule-based template (broad market, Big Tech, lower volatility, risk parity, mirror my wallet). A Monte Carlo simulation fitted on real history: up to 10 years of the real stock's prices when the token tracks it, otherwise the token's own. Headline numbers, a fan chart and 1–10 year horizons. Then turn the portfolio into Jupiter swaps you review and sign. |
| **Daily story and Blinks** | A daily note with a dated image to save (date, sources and finding included), a link to the latest story, and Solana Blinks to share an asset or the story with buy buttons. |

### What's beyond the Builder Kit recipe

The track's example build lists tokenised stocks on Solana. truetrack adds:

- the comparison with the **real stock price** and price-basis detection (Coingecko's RWA data is the onchain market, not the underlying);
- **closed-market drift**;
- **explanations** of each move with sourced, dated evidence, and a calendar of what moves markets;
- **wallet PnL and ROI** rebuilt from onchain transactions;
- a **Monte Carlo simulator** on real history that ends in a **portfolio built onchain** with user-signed swaps;
- **Blinks** and a daily story.

## How the Coingecko API is used

Coingecko is the data spine of the product. Every view that shows its data credits it, with the data time.

| Endpoint | Used for |
|---|---|
| `/rwas/markets` | Every tokenised stock and ETF, its underlying and market data |
| `/rwas/{id}?tokens=true` | The tokens of each underlying across issuers: issuer, Solana mint, grouping |
| `/coins/markets` (categories `tokenized-stock`, `tokenized-exchange-traded-funds-etfs`) | Price, 24h change, volume and market cap for 650+ Solana tokens |
| `/coins/list?include_platform=true` | Solana mint fallback for tokens not yet linked to an RWA |
| `/rwas/{id}/market_chart` (hourly) | Closed-market drift |
| `/coins/{id}/market_chart` | Token history for the simulator, wallet valuation over time |
| `/rwas/{id}/tickers?depth=true`, `/coins/{id}/tickers` | Liquidity, cost to move the price 2%, where to buy |
| `/onchain/networks/solana/tokens/{mint}/pools`, `/trades` | Solana pool activity and recent trades |

Responses are cached on the server (about 5 minutes for prices, longer for slow-changing lists). The API key is used only on the server.

## How Solana is used

- **Wallet sign-in** with Privy: Phantom, Solflare, Backpack, WalletConnect QR, or email/Google with an embedded Solana wallet.
- **Onchain holdings** read from SPL Token and Token-2022 accounts.
- **Performance from onchain history:** the wallet's transactions (via Helius) are classified into buys, sells and transfers to compute cost basis, PnL and ROI.
- **Swaps the user signs:** buying one token, or a whole simulated portfolio, builds Jupiter USDC swaps that the user reviews and signs in their own wallet. The server never signs.
- **Deposits** into the embedded wallet by Solana address, QR code or a transfer signed in another wallet.
- **Solana Actions / Blinks** for assets and the daily story, with buy buttons that return a transaction for the user to sign.

## Data sources

- **Coingecko API:** tokens, prices, history, liquidity, onchain pools and trades.
- **Alpaca (IEX):** real stock prices, corporate actions, trading calendar, news. *IEX Real-Time Price and Last Sale.*
- **Yahoo Finance:** real-price fallback, earnings dates, intraday sessions.
- **Federal Reserve and BEA:** FOMC and GDP/PCE release schedules.
- **Investing.com:** embedded economic calendar widget.
- **Helius:** Solana RPC and transaction history. **Jupiter:** swaps.

Real data only: missing values show as "—", nothing is filled in or estimated without saying so.

## Architecture

- Next.js 16 (App Router), React 19, TypeScript.
- Deployed on Cloudflare Workers with OpenNext; server caches in R2.
- All third-party keys stay on the server; the browser talks to Solana through a read-only RPC proxy. API routes are rate-limited and validate input against the list of known assets.

## Run it locally

```bash
npm install
cp .env.example .env.local   # add your keys (see below)
npm run dev
```

Open http://localhost:3000.

| Variable | Needed for |
|---|---|
| `COINGECKO_API_KEY` | All market data (pro API; without it the public API is used and rate limits are low) |
| `SOLANA_RPC_URL` | Holdings and history (a Helius URL; falls back to the public RPC) |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Wallet sign-in |
| `NEXT_PUBLIC_PRIVY_FUNDING_ENABLED` | Optional. Enable Privy funding in the dashboard first, then set this to `true` before building. Off by default. |
| `ALPACA_API_KEY_ID`, `ALPACA_API_SECRET_KEY` | Real stock prices, corporate actions, news (Yahoo is the fallback) |
| `JUPITER_API_KEY` | Faster swap quotes (optional) |
| `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` | Your own WalletConnect project (optional) |
| `FRED_API_KEY` | CPI, jobs and PPI dates in Key dates (optional) |

Other scripts: `npm run data:rwa-index` refreshes the saved token index; `npm run preview` runs the Cloudflare build locally; deployment is described in [docs/deploy-cloudflare.md](docs/deploy-cloudflare.md).

## Disclaimer

truetrack is an analytics tool. The simulator is a simulation, not a forecast, and nothing here is investment advice. Tokenised stocks are restricted in many countries; check each issuer's eligibility before buying.

---

Market data provided by [CoinGecko](https://www.coingecko.com).
