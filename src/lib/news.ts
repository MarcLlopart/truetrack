import "server-only";

import { cacheLife } from "next/cache";

/**
 * Recent headlines for a US ticker from Alpaca's News API (Benzinga and other
 * feeds; available on the free plan with the existing ALPACA keys). Only the
 * headline, source, time and a link to the original are kept: article text is
 * never stored or shown. Without keys, or on any error, returns null.
 */

export const NEWS_ATTRIBUTION = "News via Alpaca (Benzinga and other feeds)";

export interface Headline {
  id: number;
  headline: string;
  /** Feed the article came from, e.g. "benzinga". */
  source: string;
  /** ISO 8601. */
  at: string;
  url: string | null;
  /** Tickers the article is tagged with. */
  symbols: string[];
}

interface RawNews {
  news?: {
    id: number;
    headline: string;
    source: string;
    created_at: string;
    url?: string | null;
    symbols?: string[];
  }[];
}

/** Headlines tagged with `symbol` (Alpaca form, e.g. "BRK.B") in the last `hours`, newest first. */
export async function getHeadlines(symbol: string, hours = 48, limit = 10): Promise<Headline[] | null> {
  "use cache";
  cacheLife({ stale: 300, revalidate: 300, expire: 1800 });

  const id = process.env.ALPACA_API_KEY_ID?.trim();
  const secret = process.env.ALPACA_API_SECRET_KEY?.trim();
  if (!id || !secret) return null;
  const url = new URL("https://data.alpaca.markets/v1beta1/news");
  url.searchParams.set("symbols", symbol);
  url.searchParams.set("start", new Date(Date.now() - hours * 3_600_000).toISOString());
  url.searchParams.set("limit", String(limit));
  url.searchParams.set("sort", "desc");
  url.searchParams.set("include_content", "false");
  try {
    const res = await fetch(url, {
      headers: { accept: "application/json", "APCA-API-KEY-ID": id, "APCA-API-SECRET-KEY": secret },
      cache: "no-store",
    });
    if (!res.ok) {
      console.warn(`Alpaca news for ${symbol} failed with HTTP ${res.status}`);
      return null;
    }
    const body = (await res.json()) as RawNews;
    return (body.news ?? [])
      .filter((n) => n.headline && n.created_at)
      .map((n) => ({
        id: n.id,
        headline: n.headline.trim(),
        source: n.source || "unknown",
        at: n.created_at,
        // Only http(s) links are shown.
        url: n.url && /^https?:\/\//i.test(n.url) ? n.url : null,
        symbols: n.symbols ?? [],
      }));
  } catch (error) {
    console.warn(`Alpaca news for ${symbol} failed:`, error instanceof Error ? error.message : error);
    return null;
  }
}
