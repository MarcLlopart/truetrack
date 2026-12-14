/**
 * Real-price attribution, shared by pages, the story card, its share image and
 * the Blink. Plain strings (no JSX) so ImageResponse routes can import it too.
 *
 * IEX's terms require "IEX Real-Time Price and Last Sale" wherever IEX-sourced
 * prices (Alpaca's free feed) are displayed.
 */

export const ALPACA_IEX = "Alpaca (IEX)";
export const YAHOO = "Yahoo Finance";
export const IEX_ATTRIBUTION = "IEX Real-Time Price and Last Sale";
/** Every real-price provider, in the order the data layer tries them. */
export const REAL_SOURCES_ALL = `${ALPACA_IEX}, ${YAHOO}`;

/** True when any of the named sources is IEX data. */
export function usesIex(sources: string | readonly (string | null | undefined)[]): boolean {
  const list = typeof sources === "string" ? [sources] : sources;
  return list.some((s) => !!s && /\bIEX\b/.test(s));
}

/**
 * "Share prices: Alpaca (IEX), Yahoo Finance · IEX Real-Time Price and Last Sale".
 * Pass the sources actually shown; the IEX line is added only when IEX data is among them.
 */
export function realPriceCredit(sources: string | readonly (string | null | undefined)[] = REAL_SOURCES_ALL, label = "Share prices"): string {
  const list = (typeof sources === "string" ? [sources] : sources).filter((s): s is string => !!s);
  if (!list.length) return "";
  const names = [...new Set(list.flatMap((s) => s.split(/,\s*/)))].join(", ");
  return `${label}: ${names}${usesIex(list) ? ` · ${IEX_ATTRIBUTION}` : ""}`;
}
