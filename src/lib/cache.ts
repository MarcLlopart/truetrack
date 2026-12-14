import "server-only";

import { unstable_cache } from "next/cache";

/**
 * Cross-request cache for server data, without Cache Components.
 *
 * Wraps Next.js `unstable_cache`, which stores results in Next's data cache:
 * on Node in the server's cache, on Cloudflare Workers in OpenNext's
 * incremental cache (R2), so entries persist across isolates and deployments.
 * The key is `name` plus the call's arguments. After `revalidateSeconds` the
 * next caller gets the stored value while it refreshes in the background
 * (stale-while-revalidate), like the `revalidate` of the old cacheLife profiles.
 *
 * Results are stored as JSON: cached functions must return plain data (no Map,
 * Set, Date, undefined-only fields or class instances). Errors are not cached;
 * they reach the caller with their class intact.
 *
 * Bump CACHE_VERSION when a cached function's return shape changes, so old
 * entries in R2 are not read back by new code.
 */
const CACHE_VERSION = "v1";

export function cached<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  name: string,
  revalidateSeconds: number,
): (...args: A) => Promise<R> {
  return unstable_cache(fn, ["truetrack", CACHE_VERSION, name], { revalidate: revalidateSeconds });
}
