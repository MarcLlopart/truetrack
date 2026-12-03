/**
 * Live check of Coingecko's RWA and onchain endpoints on the configured key.
 * Prints HTTP status and the top-level shape of each response, never the key.
 *
 * Run: npm run check:rwa            (summary)
 *      npm run check:rwa -- --dump  (also writes raw JSON to /tmp/truetrack-rwa/)
 */
import { mkdirSync, writeFileSync } from "node:fs";

import { getReferencePrices, mapToReference, referenceForRwa } from "../src/lib/reference";

const KEY = process.env.COINGECKO_API_KEY?.trim();
const BASE = KEY ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
const DUMP = process.argv.includes("--dump");
const DUMP_DIR = "/tmp/truetrack-rwa";

type Result = { path: string; status: number; ok: boolean; body: unknown };
const results: Result[] = [];

async function get(path: string, params: Record<string, string | number | boolean> = {}): Promise<Result> {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { accept: "application/json" };
  if (KEY) headers["x-cg-pro-api-key"] = KEY;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers });
    if (res.status === 429 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 15_000));
      continue;
    }
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {}
    const label = path + (url.search ? url.search : "");
    const r = { path: label, status: res.status, ok: res.ok, body };
    results.push(r);
    if (DUMP) {
      mkdirSync(DUMP_DIR, { recursive: true });
      writeFileSync(`${DUMP_DIR}/${label.replace(/[^a-z0-9]+/gi, "_").slice(0, 150)}.json`, text);
    }
    return r;
  }
}

/** Compact top-level shape: keys with value types, arrays with length and first item's keys. */
function shape(v: unknown, depth = 0): string {
  if (Array.isArray(v)) {
    const first = v[0];
    return `Array(${v.length})` + (first !== undefined && depth < 2 ? ` of ${shape(first, depth + 1)}` : "");
  }
  if (v && typeof v === "object") {
    if (depth >= 2) return `{${Object.keys(v).length} keys}`;
    return (
      "{ " +
      Object.entries(v as Record<string, unknown>)
        .map(([k, x]) => `${k}: ${x && typeof x === "object" ? shape(x, depth + 1) : typeof x}`)
        .join(", ") +
      " }"
    );
  }
  return typeof v;
}

function report(r: Result) {
  const errMsg =
    !r.ok && r.body && typeof r.body === "object" ? " " + JSON.stringify(r.body).slice(0, 300) : "";
  console.log(`\n[${r.status}] ${r.path}${errMsg}`);
  if (r.ok) console.log("  " + shape(r.body).slice(0, 1500));
}

type RwaMarket = { id: string; symbol: string; name: string; asset_type?: string; [k: string]: unknown };
type RwaToken = {
  id?: string;
  symbol?: string;
  name?: string;
  platforms?: Record<string, unknown>;
  issuer_details?: { id?: string; name?: string } | null;
  [k: string]: unknown;
};

function solanaMintOf(t: RwaToken): string | null {
  const s = t.platforms?.solana;
  if (typeof s === "string") return s || null;
  if (s && typeof s === "object") {
    const o = s as Record<string, unknown>;
    const v = o.contract_address ?? o.address;
    return typeof v === "string" && v ? v : null;
  }
  return null;
}

async function allRwaMarkets(assetType: string): Promise<RwaMarket[]> {
  const out: RwaMarket[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await get("/rwas/markets", { asset_type: assetType, per_page: 250, page, vs_currency: "usd" });
    if (page === 1) report(r);
    if (!r.ok || !Array.isArray(r.body)) break;
    out.push(...(r.body as RwaMarket[]));
    if ((r.body as unknown[]).length < 250) break;
  }
  return out;
}

async function main() {
  console.log(`Base: ${KEY ? "pro API (key set)" : "public API (no key)"}`);

  // 1. Markets
  const stocks = await allRwaMarkets("stock");
  const etfs = await allRwaMarkets("etf");
  console.log(`\n/rwas/markets: ${stocks.length} stock RWAs, ${etfs.length} ETF RWAs`);
  if (stocks[0]) console.log("  sample stock row:", JSON.stringify(stocks[0]).slice(0, 800));

  // 2. Detail with tokens, for every stock/ETF RWA (to count Solana coverage).
  const rwas = [...stocks.map((s) => ({ ...s, kind: "stock" })), ...etfs.map((s) => ({ ...s, kind: "etf" }))];
  const solanaByRwa = new Map<string, { kind: string; symbol: string; name: string; tokens: { id?: string; mint: string; issuer?: string }[] }>();
  let detailFailures = 0;
  let firstDetail = true;
  for (const rwa of rwas) {
    const r = await get(`/rwas/${rwa.id}`, { tokens: true, tokenized_market_data: true });
    if (firstDetail) {
      report(r);
      firstDetail = false;
      if (r.ok) console.log("  sample detail:", JSON.stringify(r.body).slice(0, 1500));
    }
    if (!r.ok) {
      detailFailures++;
      if (detailFailures <= 2) report(r);
      continue;
    }
    const tokens = ((r.body as { tokens?: RwaToken[] }).tokens ?? [])
      .map((t) => ({ id: t.id, mint: solanaMintOf(t), issuer: t.issuer_details?.name }))
      .flatMap((t) => (t.mint ? [{ ...t, mint: t.mint }] : []));
    if (tokens.length) solanaByRwa.set(rwa.id, { kind: rwa.kind, symbol: rwa.symbol, name: rwa.name, tokens });
  }
  const solStocks = [...solanaByRwa.values()].filter((v) => v.kind === "stock").length;
  const solEtfs = [...solanaByRwa.values()].filter((v) => v.kind === "etf").length;
  const solTokens = [...solanaByRwa.values()].reduce((n, v) => n + v.tokens.length, 0);
  console.log(
    `\nSolana coverage via /rwas/{id}: ${solStocks} stock RWAs, ${solEtfs} ETF RWAs, ${solTokens} Solana tokens` +
      ` (detail failures: ${detailFailures}/${rwas.length})`,
  );

  // Compare with today's path: category markets + /coins/list mints.
  const list = await get("/coins/list", { include_platform: true });
  const mints = new Map<string, string>();
  for (const c of (list.body as { id: string; platforms?: Record<string, string | null> }[]) ?? []) {
    const m = c.platforms?.solana?.trim();
    if (m) mints.set(c.id, m);
  }
  const oldIds = new Map<string, string>();
  for (const cat of ["tokenized-exchange-traded-funds-etfs", "tokenized-stock"]) {
    for (let page = 1; page <= 20; page++) {
      const r = await get("/coins/markets", { vs_currency: "usd", category: cat, per_page: 250, page });
      const rows = (r.body as { id: string; name: string }[]) ?? [];
      for (const row of rows) if (mints.has(row.id) && !oldIds.has(row.id)) oldIds.set(row.id, row.name);
      if (rows.length < 250) break;
    }
  }
  const newMints = new Set([...solanaByRwa.values()].flatMap((v) => v.tokens.map((t) => t.mint)));
  const oldMints = new Map([...oldIds].map(([id, name]) => [mints.get(id)!, `${name} (${id})`]));
  const onlyOld = [...oldMints].filter(([m]) => !newMints.has(m));
  const onlyNew = [...newMints].filter((m) => !oldMints.has(m));
  console.log(`Current path (getSolanaTokenizedAssets): ${oldMints.size} Solana tokens`);
  console.log(`  in both: ${[...newMints].filter((m) => oldMints.has(m)).length}`);
  console.log(`  only in current path (${onlyOld.length}):`, onlyOld.map(([, n]) => n).join("; "));
  const issuerOfMint = new Map(
    [...solanaByRwa.values()].flatMap((v) => v.tokens.map((t) => [t.mint, t.issuer ?? "unknown"] as const)),
  );
  const onlyNewByIssuer = onlyNew.reduce<Record<string, number>>((acc, m) => {
    const k = issuerOfMint.get(m) ?? "unknown";
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`  only in RWA path (${onlyNew.length}), by issuer:`, JSON.stringify(onlyNewByIssuer));

  // 3. Ticker check: RWA symbol vs mapToReference.
  const mismatches: string[] = [];
  const unmapped: string[] = [];
  for (const rwa of rwas) {
    const ref = mapToReference(rwa.name, undefined);
    const sym = rwa.symbol.toUpperCase();
    if (!ref) unmapped.push(`${rwa.name}=${sym}`);
    else if (ref.kind === "listed" && ref.ticker !== sym) mismatches.push(`${rwa.name}: RWA ${sym} vs map ${ref.ticker}`);
    else if (ref.kind === "private") mismatches.push(`${rwa.name}: RWA ${sym} vs map private`);
  }
  console.log(`\nTicker check over ${rwas.length} RWAs: ${mismatches.length} mismatches, ${unmapped.length} not in map`);
  for (const m of mismatches) console.log("  mismatch:", m);
  console.log("  symbols that look odd (not A-Z/./-, 1-6 chars):",
    rwas.filter((r) => !/^[A-Z][A-Z.\-]{0,5}$/.test(r.symbol.toUpperCase())).map((r) => `${r.name}=${r.symbol}`).join("; ") || "none");

  // 3b. Does Yahoo price the ticker referenceForRwa derives, for every RWA?
  const derived = rwas.map((r) => ({ r, ref: referenceForRwa(r) }));
  const listed = derived.filter((d) => d.ref?.kind === "listed");
  const priced = new Map<string, unknown>();
  const tickers = [...new Set(listed.map((d) => d.ref!.ticker!))];
  for (let i = 0; i < tickers.length; i += 100) {
    try {
      for (const [t, p] of await getReferencePrices(tickers.slice(i, i + 100))) priced.set(t, p);
    } catch (e) {
      console.log(`  Yahoo batch ${i / 100 + 1} failed: ${(e as Error).message}`);
    }
  }
  const unpriced = listed.filter((d) => !priced.has(d.ref!.ticker!));
  console.log(
    `\nYahoo check: ${listed.length} RWAs map to a listed ticker, ${derived.length - listed.length} to private/pre-IPO/unknown;` +
      ` Yahoo priced ${listed.length - unpriced.length}, not ${unpriced.length}`,
  );
  for (const d of unpriced) console.log(`  no Yahoo price: ${d.r.name} (rwa ${d.r.id}) -> ${d.ref!.ticker}`);
  for (const d of derived.filter((d) => d.ref?.kind !== "listed")) {
    console.log(`  not listed: ${d.r.name} (${d.r.symbol}) -> ${d.ref?.kind === "private" ? d.ref.reason : "no ticker found"}`);
  }

  // 4. Charts, tickers, issuers for a few assets.
  const pick = (sym: string) => rwas.find((r) => r.symbol.toUpperCase() === sym);
  const sample = ["TSLA", "AAPL", "NVDA", "SPY", "COIN"].map(pick).filter(Boolean) as RwaMarket[];
  console.log("\nSample RWA ids:", sample.map((s) => `${s.symbol}=${s.id}`).join(", "));
  const tsla = sample[0];
  if (tsla) {
    for (const [days, interval] of [[100, "hourly"], [365, "daily"], ["max", undefined]] as const) {
      const r = await get(`/rwas/${tsla.id}/market_chart`, { vs_currency: "usd", days, ...(interval ? { interval } : {}) });
      report(r);
      const prices = (r.body as { tokenized_prices?: [number, number][] })?.tokenized_prices;
      if (prices?.length) {
        const gaps = prices.slice(1).map((p, i) => p[0] - prices[i][0]);
        const median = gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] / 3_600_000;
        console.log(
          `  ${prices.length} points, ${new Date(prices[0][0]).toISOString()} → ${new Date(prices.at(-1)![0]).toISOString()}, median step ${median.toFixed(2)} h`,
        );
      }
    }
    const t = await get(`/rwas/${tsla.id}/tickers`, { depth: true });
    report(t);
    if (t.ok) console.log("  sample:", JSON.stringify(t.body).slice(0, 1000));
  }

  const issuers = await get("/rwas/issuers/list");
  report(issuers);
  if (issuers.ok) console.log("  sample:", JSON.stringify(issuers.body).slice(0, 500));
  const firstIssuer = Array.isArray(issuers.body) ? (issuers.body[0] as { id?: string })?.id : undefined;
  const xstocksIssuer =
    (Array.isArray(issuers.body) &&
      (issuers.body as { id: string; name?: string }[]).find((i) => /xstock|backed/i.test(`${i.id} ${i.name}`))?.id) ||
    firstIssuer;
  if (xstocksIssuer) {
    const r = await get(`/rwas/issuers/${xstocksIssuer}`);
    report(r);
    if (r.ok) console.log("  sample:", JSON.stringify(r.body).slice(0, 800));
  }

  // 5. Onchain for an xStocks mint (Tesla xStock if found).
  const tslaSol = tsla ? solanaByRwa.get(tsla.id)?.tokens : undefined;
  const xMint = tslaSol?.find((t) => /xstock|backed/i.test(t.issuer ?? ""))?.mint ?? tslaSol?.[0]?.mint;
  console.log(`\nOnchain checks on mint ${xMint} (${tslaSol?.find((t) => t.mint === xMint)?.issuer})`);
  if (xMint) {
    for (const p of ["trades", "pools", "info"]) {
      const r = await get(`/onchain/networks/solana/tokens/${xMint}/${p}`);
      report(r);
      const data = (r.body as { data?: unknown })?.data;
      if (p === "trades" && Array.isArray(data)) console.log(`  ${data.length} trades; first: ${JSON.stringify(data[0]).slice(0, 500)}`);
      if (p === "pools" && Array.isArray(data)) console.log(`  ${data.length} pools`);
      if (p === "info") console.log("  holders:", JSON.stringify((data as { attributes?: { holders?: unknown } })?.attributes?.holders));
    }
  }

  console.log("\nStatus summary:");
  const seen = new Map<string, number[]>();
  for (const r of results) {
    const k = r.path.split("?")[0].replace(/\/rwas\/(?!markets|issuers)[^/]+/, "/rwas/{id}").replace(/issuers\/(?!list)[^/]+/, "issuers/{id}").replace(/tokens\/[^/]+/, "tokens/{address}");
    seen.set(k, [...(seen.get(k) ?? []), r.status]);
  }
  for (const [k, s] of seen) {
    const counts = Object.entries(s.reduce<Record<number, number>>((a, x) => ((a[x] = (a[x] ?? 0) + 1), a), {}));
    console.log(`  ${k}: ${counts.map(([st, n]) => `${st}×${n}`).join(", ")}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
