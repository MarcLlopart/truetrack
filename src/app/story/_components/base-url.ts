import "server-only";

import { headers } from "next/headers";

/** Absolute origin of this request, for og:image URLs (falls back to the configured site URL). */
export async function requestOrigin(): Promise<URL | undefined> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (host) return new URL(`${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`);
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return site ? new URL(`https://${site}`) : undefined;
}
