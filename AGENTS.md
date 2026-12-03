<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project: truetrack

What is really moving markets, seen through tokenised stocks and ETFs on Solana.
Built for the Coingecko × Superteam Earn Solana hackathon, Analytics track.

### Hackathon rules that constrain the code
- Coingecko API data must be the core of the product. Credit Coingecko wherever its data is shown (attribution guide).
- Solana must be used for real: Solana onchain data, wallet connect, signing, payments or Actions/Blinks.
- Real data only. Never show made-up prices or results; fabricated results disqualify the entry.
- Never commit API keys. Keys live in `.env.local` (git-ignored); `.env.example` lists the names with no values.
- The Coingecko key is server-only: call Coingecko from route handlers, never from browser code.
- The free Analyst key stops working on 31 Dec 2026.
