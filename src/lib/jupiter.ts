import "server-only";

/**
 * Server-side client for Jupiter's Swap API v2 (Meta-Aggregator: /order + /execute),
 * documented at https://developers.jup.ag/docs/swap/order-and-execute.
 * JUPITER_API_KEY is optional: keyless requests are limited to 0.5 req/s.
 * Nothing here signs anything; the user's wallet signs in the browser.
 */

const BASE = "https://api.jup.ag/swap/v2";

export class JupiterError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "JupiterError";
  }
}

function headers(): Record<string, string> {
  const h: Record<string, string> = { accept: "application/json" };
  const key = process.env.JUPITER_API_KEY?.trim();
  if (key) h["x-api-key"] = key;
  return h;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let nextSlot = 0;
/** Longest a request may queue for a keyless Jupiter slot before we say "busy". */
const MAX_QUEUE_WAIT_MS = 10_000;
const KEYLESS_INTERVAL_MS = 2100;

/** Jupiter's Retry-After in seconds, clamped to 1–60 (default 5) before we repeat it to users. */
export function retryAfterSeconds(res: Response): number {
  return Math.min(60, Math.max(1, Number(res.headers.get("retry-after")) || 5));
}

/** Jupiter's keyless limit is in use by other requests; try again shortly. */
export class JupiterBusyError extends JupiterError {
  constructor(readonly retryAfterSeconds: number) {
    super(`Jupiter is busy right now. Try again in about ${retryAfterSeconds} s.`, 503);
    this.name = "JupiterBusyError";
  }
}

/**
 * Keep keyless Jupiter calls (/order and /build share the limit) at or below
 * 0.5 per second across this process. One global queue: when the wait for a
 * slot would exceed MAX_QUEUE_WAIT_MS, refuse at once with JupiterBusyError
 * instead of stalling the caller (the slot is not reserved).
 */
export async function jupiterSlot(): Promise<void> {
  if (process.env.JUPITER_API_KEY?.trim()) return;
  const now = Date.now();
  const slot = Math.max(now, nextSlot);
  const wait = slot - now;
  if (wait > MAX_QUEUE_WAIT_MS) throw new JupiterBusyError(Math.ceil(wait / 1000));
  nextSlot = slot + KEYLESS_INTERVAL_MS;
  if (wait > 0) await sleep(wait);
}

export interface JupiterOrder {
  requestId: string;
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  slippageBps: number;
  priceImpact?: number;
  priceImpactPct?: string;
  feeBps?: number;
  feeMint?: string;
  inUsdValue?: number;
  outUsdValue?: number;
  router?: string;
  /** Base64 unsigned transaction when `taker` is set; null/"" otherwise. */
  transaction: string | null;
  errorCode?: number;
  errorMessage?: string;
  error?: string;
}

export async function getOrder(params: {
  inputMint: string;
  outputMint: string;
  amount: string;
  taker?: string;
}): Promise<JupiterOrder> {
  const url = new URL(`${BASE}/order`);
  url.searchParams.set("inputMint", params.inputMint);
  url.searchParams.set("outputMint", params.outputMint);
  url.searchParams.set("amount", params.amount);
  if (params.taker) url.searchParams.set("taker", params.taker);

  for (let attempt = 0; ; attempt++) {
    await jupiterSlot();
    const res = await fetch(url, { headers: headers(), cache: "no-store" });
    if (res.status === 429) {
      // Jupiter's own limit: one short retry, then report busy rather than stall.
      if (attempt < 1) {
        await sleep(2000);
        continue;
      }
      throw new JupiterBusyError(retryAfterSeconds(res));
    }
    const body = (await res.json().catch(() => null)) as JupiterOrder | null;
    if (!res.ok || !body) {
      throw new JupiterError(body?.error ?? `Jupiter /order failed with HTTP ${res.status}`, res.status);
    }
    return body;
  }
}

export interface JupiterExecuteResult {
  status: "Success" | "Failed";
  signature?: string;
  code: number;
  error?: string;
  totalInputAmount?: string;
  totalOutputAmount?: string;
}

export async function executeOrder(signedTransaction: string, requestId: string): Promise<JupiterExecuteResult> {
  const res = await fetch(`${BASE}/execute`, {
    method: "POST",
    headers: { ...headers(), "content-type": "application/json" },
    body: JSON.stringify({ signedTransaction, requestId }),
    cache: "no-store",
  });
  const body = (await res.json().catch(() => null)) as JupiterExecuteResult | null;
  if (!body) throw new JupiterError(`Jupiter /execute failed with HTTP ${res.status}`, res.status);
  return body;
}
