import "server-only";

/**
 * Best-effort per-IP rate limiting for API routes that spend a keyed quota
 * (Coingecko, Solana RPC, Jupiter). Fixed one-minute windows, kept in memory:
 * each server instance counts on its own and counts reset on restart, so this
 * slows down casual abuse; the host's firewall/rate limiting is the real backstop.
 *
 * Responses served from a CDN cache (public, s-maxage) never reach this check,
 * which is fine: they cost no upstream quota.
 */

const WINDOW_MS = 60_000;
const MAX_TRACKED = 10_000;

const hits = new Map<string, { count: number; resetAt: number }>();

/** Client IP from the host's headers: Cloudflare's CF-Connecting-IP (not spoofable there), else x-forwarded-for (Vercel). */
export function clientIp(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim().slice(0, 64);
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim().slice(0, 64);
  return request.headers.get("x-real-ip")?.trim().slice(0, 64) || "unknown";
}

/**
 * Counts this request against `bucket` for the caller's IP. Returns a 429
 * response once `perMinute` is exceeded, or null when the request may proceed.
 */
export function rateLimit(request: Request, bucket: string, perMinute: number): Response | null {
  const now = Date.now();
  if (hits.size > MAX_TRACKED) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    // Still full of live windows: start over rather than grow without bound.
    if (hits.size > MAX_TRACKED) hits.clear();
  }
  const key = `${bucket}|${clientIp(request)}`;
  const entry = hits.get(key);
  if (!entry || entry.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return null;
  }
  entry.count++;
  if (entry.count <= perMinute) return null;
  const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  return Response.json(
    { error: "Too many requests. Try again in a minute." },
    { status: 429, headers: { "retry-after": String(retryAfter), "cache-control": "no-store" } },
  );
}

/** True when the declared body size is over `max` bytes (or not a number). */
export function bodyTooLarge(request: Request, max: number): boolean {
  const declared = request.headers.get("content-length");
  if (declared === null) return false;
  const n = Number(declared);
  return !Number.isFinite(n) || n > max;
}

/** Reads the body as text, refusing more than `max` bytes even without a content-length. */
export async function readTextLimited(request: Request, max: number): Promise<string | null> {
  if (bodyTooLarge(request, max)) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
