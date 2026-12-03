import { executeOrder } from "@/lib/jupiter";
import { rateLimit, readTextLimited } from "@/lib/rate-limit";

/**
 * POST /api/swap/execute  { signedTransaction: base64, requestId }
 * Forwards a transaction the user has already signed in their wallet to
 * Jupiter's /execute, which lands it. The server never holds a key and
 * cannot sign; an unsigned transaction is rejected by Jupiter.
 */
export async function POST(request: Request) {
  const limited = rateLimit(request, "swap-execute", 20);
  if (limited) return limited;
  const text = await readTextLimited(request, 8 * 1024);
  if (text === null) return Response.json({ error: "Request too large." }, { status: 413 });
  let body: { signedTransaction?: unknown; requestId?: unknown } | null;
  try {
    body = JSON.parse(text) as { signedTransaction?: unknown; requestId?: unknown } | null;
  } catch {
    body = null;
  }
  const signedTransaction = body?.signedTransaction;
  const requestId = body?.requestId;
  if (
    typeof signedTransaction !== "string" ||
    !/^[A-Za-z0-9+/=]{100,4000}$/.test(signedTransaction) ||
    typeof requestId !== "string" ||
    !/^[A-Za-z0-9-]{8,64}$/.test(requestId)
  ) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  try {
    const result = await executeOrder(signedTransaction, requestId);
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("POST /api/swap/execute failed:", error instanceof Error ? error.message : error);
    return Response.json({ error: "Jupiter did not accept the transaction." }, { status: 502 });
  }
}
