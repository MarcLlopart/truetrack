import { ImageResponse } from "next/og";

import { realPriceCredit } from "@/components/ui/attribution";
import { fmtPct, fmtUsd, getAssetBlinkData } from "@/lib/actions";
import { rateLimit } from "@/lib/rate-limit";

/**
 * GET /api/actions/asset/[id]/icon: the square image a Blink shows, drawn from
 * real data (CoinGecko price, Yahoo Finance real price). Cached briefly.
 */
const SIZE = 600;
const INK = "#0d0f12";
const MUTED = "#5b6270";
const ACCENT = "#2f5be8";
const UP = "#15803d";
const DOWN = "#b91c1c";

export async function GET(request: Request, ctx: RouteContext<"/api/actions/asset/[id]/icon">) {
  // Rendering a PNG costs CPU and a Coingecko call; responses are CDN-cacheable.
  const limited = rateLimit(request, "actions-icon", 60);
  if (limited) return limited;
  const { id } = await ctx.params;
  const data = /^[a-z0-9-]{1,120}$/.test(id) ? await getAssetBlinkData(id).catch(() => null) : null;
  if (!data) return new Response("Not found", { status: 404 });

  const m = data.market;
  const symbol = (m?.symbol ?? data.token.symbol).toUpperCase();
  const change = m?.change24h ?? null;
  const gap = data.comparison.status === "gap" ? data.comparison.gapPct : null;
  const gapText =
    gap != null
      ? `${fmtPct(gap)} vs real ${data.ticker}`
      : data.privateCompany
        ? "Private company: no public price"
        : data.comparison.status === "basis-differs"
          ? "Not priced per one share"
          : "Real price unavailable";

  // Name the real-price provider actually used; IEX data carries IEX's attribution.
  const realCredit = data.real ? realPriceCredit(data.real.source, "Real stock price") : "";

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#ffffff",
          color: INK,
          padding: 48,
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", fontSize: 34, fontWeight: 700 }}>
          <span>true</span>
          <span style={{ color: ACCENT }}>track</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 24 }}>
          {m?.image ? (
            // eslint-disable-next-line @next/next/no-img-element -- rendered by ImageResponse, not the browser
            <img src={m.image} width={112} height={112} alt="" style={{ borderRadius: 56 }} />
          ) : null}
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 56, fontWeight: 700 }}>{symbol}</div>
            <div style={{ fontSize: 26, color: MUTED }}>{`${data.token.rwa.name} · ${data.token.issuer ?? "issuer unknown"}`}</div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 20 }}>
            <div style={{ fontSize: 72, fontWeight: 700 }}>{fmtUsd(m?.price)}</div>
            {change != null ? (
              <div style={{ fontSize: 32, color: change >= 0 ? UP : DOWN }}>{`${fmtPct(change)} 24h`}</div>
            ) : null}
          </div>
          <div style={{ fontSize: 30, color: gap == null ? MUTED : Math.abs(gap) < 0.5 ? INK : gap > 0 ? UP : DOWN }}>
            {gapText}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", fontSize: 20, color: MUTED }}>
          <div>Data provided by CoinGecko</div>
          {realCredit ? <div>{realCredit}</div> : null}
        </div>
      </div>
    ),
    { width: SIZE, height: SIZE, headers: { "cache-control": "public, max-age=60, s-maxage=120", "access-control-allow-origin": "*" } },
  );
}
