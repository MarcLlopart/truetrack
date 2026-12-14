import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { shortIssuer } from "@/components/ui/fmt";
import { type MarketRow, MarketsTable } from "@/components/ui/MarketsTable";
import { SourceLine } from "@/components/ui/truth";

import { getSnapshot } from "../_data/snapshot";

export const metadata: Metadata = {
  title: "Markets",
  description: "Compare prices for tokenised stocks and ETFs on Solana with their share prices.",
};

export default function MarketsPage() {
  return (
    <div className="stack">
      <div>
        <h1>Markets</h1>
        <p className="ink2" style={{ marginTop: 4 }}>
          Compare Solana tokens with the stocks and ETFs they track. The price gap shows how far each token trades above or below the share price.
        </p>
      </div>
      <Suspense
        fallback={
          <div className="card card-pad" aria-busy="true">
            <div className="skel" style={{ width: "50%", height: 36 }} />
            <p className="muted small" style={{ marginTop: 12 }}>
              Loading tokens from CoinGecko…
            </p>
          </div>
        }
      >
        <Markets />
      </Suspense>
    </div>
  );
}

async function Markets() {
  await connection();
  let snap;
  try {
    snap = await getSnapshot();
  } catch (error) {
    console.error("Markets: snapshot failed", error);
    return (
      <div className="warnbox">
        <b>Couldn&apos;t reach CoinGecko.</b> Try again in a minute.
      </div>
    );
  }
  const rows: MarketRow[] = snap.rows
    .filter((r) => r.price != null)
    .map((r) => ({
      id: r.id,
      symbol: r.symbol,
      name: r.display,
      issuer: shortIssuer(r.issuer),
      kind: r.kind,
      ticker: r.ticker,
      image: r.image,
      price: r.price,
      change: r.change24h,
      volume: r.volume24h,
      marketCap: r.marketCap,
      gapPct: r.gapPct,
      basisDiffers: r.basisDiffers,
    }));
  return (
    <>
      <MarketsTable rows={rows} />
      <SourceLine at={snap.fetchedAt} real={snap.realAvailable ? (snap.realSources ?? true) : false} />
    </>
  );
}
