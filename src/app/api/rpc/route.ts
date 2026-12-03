import { rateLimit, readTextLimited } from "@/lib/rate-limit";
import { rpcUrl } from "@/lib/solana";

/**
 * POST /api/rpc: a narrow Solana JSON-RPC proxy for the browser.
 * Privy's wallet UI needs an RPC to read balances and simulate transactions
 * before the user signs. Going through the server keeps SOLANA_RPC_URL (which
 * may carry a provider key) off the client. Only read-only methods pass; this
 * proxy can't submit transactions.
 */
const ALLOWED = new Set([
  "getAccountInfo",
  "getBalance",
  "getBlockHeight",
  "getFeeForMessage",
  "getGenesisHash",
  "getLatestBlockhash",
  "getMinimumBalanceForRentExemption",
  "getMultipleAccounts",
  "getRecentPrioritizationFees",
  "getSignatureStatuses",
  "getSlot",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getVersion",
  "isBlockhashValid",
  "simulateTransaction",
]);

/** A signed Solana transaction is at most 1,232 bytes; 16 KB leaves room for a few calls. */
const MAX_BODY = 16 * 1024;
/** @solana/kit (used by Privy) does not batch, so a small batch is plenty. */
const MAX_BATCH = 5;
/** Per IP per minute. Privy's signing screen makes a handful of calls per swap. */
const PER_MINUTE = 120;

interface RpcCall {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

/**
 * Only our own pages may use this proxy from a browser. Browsers send
 * Sec-Fetch-Site (and Origin on POST); a script outside a browser can forge
 * them, so the rate limit below is what bounds that case.
 */
function crossSite(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return true;
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host !== new URL(request.url).host;
  } catch {
    return true;
  }
}

export async function POST(request: Request) {
  if (crossSite(request)) return Response.json({ error: "Cross-site requests are not allowed." }, { status: 403 });
  const limited = rateLimit(request, "rpc", PER_MINUTE);
  if (limited) return limited;

  const text = await readTextLimited(request, MAX_BODY);
  if (text === null) return Response.json({ error: "Request too large." }, { status: 413 });

  let body: RpcCall | RpcCall[];
  try {
    body = JSON.parse(text) as RpcCall | RpcCall[];
  } catch {
    return Response.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length === 0 || calls.length > MAX_BATCH) return Response.json({ error: "Invalid batch." }, { status: 400 });
  if (calls.some((c) => !c || typeof c !== "object" || c.jsonrpc !== "2.0" || (c.params !== undefined && !Array.isArray(c.params)))) {
    return Response.json({ error: "Invalid JSON-RPC request." }, { status: 400 });
  }
  const blocked = calls.find((c) => typeof c.method !== "string" || !ALLOWED.has(c.method));
  if (blocked) {
    const error = { code: -32601, message: `Method not allowed through this proxy: ${String(blocked.method).slice(0, 64)}` };
    return Response.json(Array.isArray(body) ? calls.map((c) => ({ jsonrpc: "2.0", id: c.id ?? null, error })) : { jsonrpc: "2.0", id: blocked.id ?? null, error });
  }

  try {
    const res = await fetch(rpcUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: text,
      cache: "no-store",
    });
    return new Response(await res.text(), {
      status: res.status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  } catch (error) {
    console.error("POST /api/rpc failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Solana RPC unavailable." }, { status: 502 });
  }
}
