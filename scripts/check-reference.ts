/**
 * Smoke check for src/lib/reference.ts.
 * Pulls real token prices for xStocks from Coingecko, maps each token to its
 * real ticker, fetches the real price from Yahoo Finance and prints the gap.
 *
 * Run: npm run check:reference
 */
import {
  computeGapPercent,
  getReferencePrices,
  mapToReference,
} from "../src/lib/reference";

const WANT = ["TSLA", "AAPL", "NVDA", "SPY", "COIN"];

type Market = { id: string; symbol: string; name: string; current_price: number | null };

async function main() {
  // Mapping sanity checks (no network).
  for (const [name, sym] of [
    ["Tesla xStock", "TSLAx"],
    ["Tesla (Ondo Tokenized Stock)", "TSLAon"],
    ["SpaceX xStock", "SPCXx"],
    ["SpaceX PreStocks", undefined],
    ["Anthropic (Pre-IPO)", undefined],
    ["OpenAI", undefined],
    ["Nasdaq Inc.", undefined],
    ["Nasdaq xStock", "QQQx"],
  ] as const) {
    console.log(`map ${JSON.stringify(name)} ->`, mapToReference(name, sym));
  }

  const key = process.env.COINGECKO_API_KEY;
  const base = key ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const headers: Record<string, string> = key ? { "x-cg-pro-api-key": key } : {};
  const res = await fetch(
    `${base}/coins/markets?vs_currency=usd&category=xstocks-ecosystem&per_page=250`,
    { headers },
  );
  if (!res.ok) throw new Error(`Coingecko ${res.status}: ${await res.text()}`);
  const markets = (await res.json()) as Market[];

  const rows = markets
    .map((m) => ({ m, ref: mapToReference(m.name, m.symbol) }))
    .filter((r) => r.ref?.kind === "listed" && WANT.includes(r.ref.ticker));

  const t0 = Date.now();
  const prices = await getReferencePrices(WANT);
  const t1 = Date.now();
  await getReferencePrices(WANT); // should be served from cache
  const t2 = Date.now();

  console.log("\nToken prices: Coingecko. Real prices: Alpaca (IEX) first, Yahoo Finance fallback.\n");
  console.table(
    rows.map(({ m, ref }) => {
      const ticker = ref!.ticker!;
      const real = prices.get(ticker);
      const gap = computeGapPercent(m.current_price, real?.price);
      return {
        token: m.name,
        ticker,
        tokenUsd: m.current_price,
        realUsd: real?.price ?? null,
        source: real?.source ?? null,
        session: real?.session ?? null,
        realMovePct: real?.changeSinceLastClosePct == null ? null : Number(real.changeSinceLastClosePct.toFixed(2)),
        closeFrom: real?.closeSource ?? null,
        realAsOf: real?.asOf ?? null,
        gapPct: gap === null ? null : Number(gap.toFixed(3)),
      };
    }),
  );
  console.log(`Real-price fetch: ${t1 - t0} ms; cached call: ${t2 - t1} ms`);

  // Edge cases: share class, non-US listing, delisted, thinly traded, unknown.
  const EDGE = ["BRK-B", "0700.HK", "SGOV", "WBD", "ATKR", "NOTATICKER"];
  const edge = await getReferencePrices(EDGE);
  console.log("\nWhich source answered (edge cases):");
  console.table(
    EDGE.map((t) => {
      const r = edge.get(t);
      return {
        ticker: t,
        source: r?.source ?? "none (no price shown)",
        price: r?.price ?? null,
        currency: r?.currency ?? null,
        session: r?.session ?? null,
        asOf: r?.asOf ?? null,
      };
    }),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
