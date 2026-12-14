"use client";

import { useMemo, useState, useSyncExternalStore } from "react";

import { INVESTING_TIME_ZONES } from "./investing-tz";

/**
 * Investing.com's free Economic Calendar widget (official webmaster tool,
 * https://www.investing.com/webmaster-tools/economic-calendar), embedded as an
 * iframe. truetrack can't read the iframe's data: Key dates and "What might explain the move"
 * keep using our own sources.
 *
 * The URL parameters (columns, importance, features, countries, calType,
 * timeZone, lang and the five colour keys) are the ones the webmaster tool
 * generates. The attribution below is Investing.com's generated markup,
 * verbatim, as their terms require.
 */

const WIDGET = "https://sslecal2.investing.com";

/** Investing.com's required attribution, exactly as their code generator outputs it. */
const POWERED_BY_HTML =
  '<div class="poweredBy" style="font-family: Arial, Helvetica, sans-serif;"><span style="font-size: 11px;color: #333333;text-decoration: none;">Real Time Economic Calendar provided by <a href="https://www.investing.com/" rel="nofollow" target="_blank" style="font-size: 11px;color: #06529D; font-weight: bold;" class="underline_link">Investing.com</a>.</span></div>';

/** Country ids from the widget's country list. United States first. */
const COUNTRIES = [
  { id: 5, name: "United States" },
  { id: 72, name: "Euro Zone" },
  { id: 4, name: "United Kingdom" },
  { id: 35, name: "Japan" },
  { id: 37, name: "China" },
  { id: 17, name: "Germany" },
  { id: 6, name: "Canada" },
  { id: 12, name: "Switzerland" },
  { id: 25, name: "Australia" },
] as const;

const IMPORTANCE = [
  { id: "3", label: "High" },
  { id: "2,3", label: "Medium and high" },
  { id: "1,2,3", label: "All" },
] as const;

/**
 * Clear light-theme colours (globals.css) for the widget's five colour keys. The widget's
 * event rows are always white (its colour keys only reach the date rows, text and borders),
 * so dark text on our light palette is used in both modes, and in dark mode the widget sits
 * in a light panel instead of being half-recoloured.
 */
const THEME = { ecoDayBackground: "#f0f1f4", defaultFont: "#0d0f12", innerBorderColor: "#e4e6eb", borderColor: "#e4e6eb", ecoDayFontColor: "#545a64" } as const;

const NARROW = "(max-width: 600px)";
/** Phones: fewer widget columns so Actual, Forecast and Previous fit (importance stays filterable above). */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(NARROW);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

const UTC_ID = 55;
const NEW_YORK_ID = 8;

/** The widget zone matching the visitor's standard (non-DST) UTC offset; null on the server or if none matches. */
function useLocalZone(): { id: number; name: string } | null {
  const offset = useSyncExternalStore(
    () => () => {},
    () => {
      const y = new Date().getFullYear();
      // JS offsets are minutes *behind* UTC; the standard one is the larger of January and July.
      return -Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset());
    },
    () => null as number | null,
  );
  return useMemo(() => {
    if (offset == null) return null;
    const hit = INVESTING_TIME_ZONES.find(([, off]) => off === offset);
    return hit ? { id: hit[0], name: hit[2] } : null;
  }, [offset]);
}

export function InvestingCalendar({ height = 560 }: { height?: number }) {
  const local = useLocalZone();
  const narrow = useNarrow();
  const [countries, setCountries] = useState<number[]>([5]);
  const [importance, setImportance] = useState<string>("2,3");
  const [zone, setZone] = useState<"utc" | "ny" | "local">("utc");

  const timeZone = zone === "utc" ? UTC_ID : zone === "ny" ? NEW_YORK_ID : (local?.id ?? UTC_ID);
  const src = useMemo(() => {
    const colours = Object.entries(THEME)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join("&");
    const params = [
      colours,
      narrow ? "columns=exc_currency,exc_actual,exc_forecast,exc_previous" : "columns=exc_flags,exc_currency,exc_importance,exc_actual,exc_forecast,exc_previous",
      `importance=${importance}`,
      "features=datepicker,timezone",
      `countries=${(countries.length ? countries : [5]).join(",")}`,
      "calType=week",
      `timeZone=${timeZone}`,
      "lang=1",
    ];
    return `${WIDGET}?${params.join("&")}`;
  }, [importance, countries, timeZone, narrow]);

  const toggle = (id: number) =>
    setCountries((cur) => (cur.includes(id) ? (cur.length > 1 ? cur.filter((c) => c !== id) : cur) : [...cur, id]));

  return (
    <div className="inv-cal">
      <div className="inv-controls">
        <div className="tabs" role="group" aria-label="Countries">
          {COUNTRIES.map((c) => (
            <button key={c.id} type="button" aria-pressed={countries.includes(c.id)} onClick={() => toggle(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
        <div className="inv-selects">
          <label className="field">
            <span>Importance</span>
            <select className="input" value={importance} onChange={(e) => setImportance(e.target.value)}>
              {IMPORTANCE.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Times in</span>
            <select className="input" value={zone} onChange={(e) => setZone(e.target.value as typeof zone)}>
              <option value="utc">UTC</option>
              <option value="ny">New York (US Eastern)</option>
              {local ? <option value="local">Your time zone ({local.name})</option> : null}
            </select>
          </label>
        </div>
      </div>

      <p className="inv-hint small muted">Swipe the calendar sideways for Forecast and Previous.</p>
      <div className="inv-frame">
        <iframe
          key={src}
          src={src}
          title="Economic calendar by Investing.com"
          width="100%"
          height={height}
          loading="lazy"
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms"
        />
      </div>
      {/* Required attribution, verbatim. Kept on a light background so its fixed colours stay readable in dark mode. */}
      <div className="inv-attribution" dangerouslySetInnerHTML={{ __html: POWERED_BY_HTML }} />
    </div>
  );
}
