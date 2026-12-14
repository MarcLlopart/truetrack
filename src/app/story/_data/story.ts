import "server-only";

import { cached } from "@/lib/cache";

import { shortIssuer } from "@/components/ui/fmt";
import { getSolanaTokenPools } from "@/lib/coingecko";
import { getClosedMarketDrift } from "@/lib/drift";

import { furthestFromReal, getSnapshot, LIQUID_USD, movers, shortName, type Group, type Row } from "../../_data/snapshot";

/**
 * The daily story: a short, shareable note on the day's moves, built only from
 * real numbers already fetched for the app (CoinGecko token data, Alpaca or Yahoo
 * Finance real prices, CoinGecko onchain pools). Every sentence is a template
 * filled with data. "What might explain the move" is only ever stated as a data fact (when it
 * moved, how far from the real stock it trades), never as news or a cause.
 */

export type Tone = "up" | "down" | "neutral";

/** One sentence of the story, made of plain text and emphasised numbers. */
export type Fact = { tone: Tone; parts: (string | { b: string })[] };

export type ClosedMove = {
  name: string;
  ticker: string | null;
  rwaId: string;
  /** Most traded token of this stock, for links. */
  leadId: string;
  /** Last regular-session hour of the token price (Coingecko hourly), ISO. */
  closeAt: string;
  /** Latest hourly point, ISO. */
  nowAt: string;
  /** Session of the US market at `nowAt`. */
  nowSession: "pre" | "post" | "closed";
  /** Token price change since the last regular-session hour, percent. */
  movePct: number;
  /** Price gap at `nowAt`, when a real pre/after-hours price exists. */
  gapNowPct: number | null;
};

export type SolanaActivity = {
  name: string;
  symbol: string;
  tokenId: string;
  pools: number;
  volume24hUsd: number;
  trades24h: number;
};

export type Story = {
  /** UTC date of the data, YYYY-MM-DD: the story's permalink. */
  date: string;
  fetchedAt: string;
  headline: string;
  facts: Fact[];
  gainers: Group[];
  losers: Group[];
  closedMoves: ClosedMove[];
  furthest: Row[];
  /** Liquid tokens with a real price but priced on a different basis from one share (no gap shown). */
  basisDiffers: number;
  solana: SolanaActivity[];
  tracking: { good: number; n: number };
  breadth: { up: number; down: number; total: number; volume: number };
  realAvailable: boolean;
  /** Sections that could not be built from live data, so are left out. */
  missing: string[];
};

const pct = (v: number, d = 1) => `${Math.abs(v).toFixed(d)}%`;
const usdShort = (v: number) =>
  v >= 1e9 ? `$${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${(v / 1e3).toFixed(0)}k`;
const hhmm = (iso: string) => iso.slice(11, 16) + " UTC";

export function storyDate(iso: string): string {
  return iso.slice(0, 10);
}

/** Token move since the last regular US session, from Coingecko's hourly RWA price. */
async function closedMove(g: Group): Promise<ClosedMove | null> {
  const rwaId = g.lead.rwaId;
  if (!rwaId || !g.ticker) return null;
  const drift = await getClosedMarketDrift(rwaId, 4);
  if (!drift || !drift.points.length) return null;
  const now = drift.points[drift.points.length - 1];
  if (now.session === "regular" || now.session === null) return null; // market open: nothing "closed" to report
  let close = null;
  for (let i = drift.points.length - 1; i >= 0; i--) {
    if (drift.points[i].session === "regular") {
      close = drift.points[i];
      break;
    }
  }
  if (!close || close.tokenPrice <= 0) return null;
  return {
    name: shortName(g.name),
    ticker: g.ticker,
    rwaId,
    leadId: g.lead.id,
    closeAt: close.t,
    nowAt: now.t,
    nowSession: now.session,
    movePct: (now.tokenPrice / close.tokenPrice - 1) * 100,
    gapNowPct: now.gapPct,
  };
}

async function solanaActivity(r: Row): Promise<SolanaActivity | null> {
  const pools = await getSolanaTokenPools(r.mint);
  if (!pools.length) return null;
  return {
    name: shortName(r.display),
    symbol: r.symbol,
    tokenId: r.id,
    pools: pools.length,
    volume24hUsd: pools.reduce((s, p) => s + (p.volume24hUsd ?? 0), 0),
    trades24h: pools.reduce((s, p) => s + (p.trades24h ?? 0), 0),
  };
}

/** Settle a list of optional lookups; failures are dropped and reported once. */
async function settle<T>(label: string, jobs: Promise<T | null>[], missing: string[]): Promise<T[]> {
  const out = await Promise.allSettled(jobs);
  const ok = out.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
  if (out.some((r) => r.status === "rejected")) {
    console.warn(`Story: some ${label} lookups failed`);
    if (!ok.length) missing.push(label);
  }
  return ok;
}

/**
 * Today's story. Cached like the snapshot it is built from: after 5 minutes a
 * fresh one is built in the background, and every figure carries `fetchedAt`.
 */
async function getStoryUncached(): Promise<Story> {

  const snap = await getSnapshot();
  const missing: string[] = [];
  const m = movers(snap, 5);
  const loser = m.losers[0];
  const gainer = m.gainers[0];

  // Closed-market moves: the biggest movers and the most traded stocks.
  const driftCandidates = [...new Map([...m.losers.slice(0, 2), ...m.gainers.slice(0, 2), ...m.traded.slice(0, 4)].map((g) => [g.key, g])).values()];
  const closedMoves = (await settle("closed-market", driftCandidates.map(closedMove), missing))
    .sort((a, b) => Math.abs(b.movePct) - Math.abs(a.movePct))
    .slice(0, 3);

  // Solana activity for the lead tokens of the most traded stocks.
  const solana = (await settle("Solana activity", m.traded.slice(0, 3).map((g) => solanaActivity(g.lead)), missing))
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);

  const furthest = snap.realAvailable ? furthestFromReal(snap, 3) : [];
  const basisDiffers = snap.rows.filter((r) => (r.volume24h ?? 0) >= LIQUID_USD && r.real != null && r.basisDiffers).length;

  const headline =
    loser && gainer && loser.lead.change24h! < 0 && gainer.lead.change24h! > 0
      ? `${nameOf(loser)} slid ${pct(loser.lead.change24h!)} on Solana. ${nameOf(gainer)} rose ${pct(gainer.lead.change24h!)}.`
      : gainer && gainer.lead.change24h! > 0
        ? `${nameOf(gainer)} led Solana's stock tokens, up ${pct(gainer.lead.change24h!)}.`
        : loser
          ? `${nameOf(loser)} had the biggest drop, down ${pct(loser.lead.change24h!)}.`
          : "Solana's stock tokens, today.";

  const facts: Fact[] = [];
  if (loser && loser.lead.change24h! < 0) {
    const issuers = new Intl.ListFormat("en-GB", { type: "conjunction" }).format([
      ...new Set(loser.tokens.map((t) => t.issuer).filter((x): x is string => !!x).map(shortIssuer)),
    ]);
    // The real stock's move since its last close (valid in every session).
    const realQ = loser.lead.real;
    const real = realQ ? realQ.changePct : null;
    facts.push({
      tone: "down",
      parts: [
        `${nameOf(loser)} tokens fell `,
        { b: pct(loser.lead.change24h!, 2) },
        ` in 24h${issuers ? ` on ${issuers}` : ""}`,
        ...(real != null && loser.ticker
          ? [`; ${loser.ticker} shares are ${real < 0 ? "down" : "up"} `, { b: pct(real, 2) }, ` ${sessionWord(realQ!.session)}`]
          : []),
      ],
    });
  }
  if (gainer && gainer.lead.change24h! > 0) {
    facts.push({
      tone: "up",
      parts: [
        `${shortName(gainer.name)} (${gainer.lead.symbol}) rose `,
        { b: pct(gainer.lead.change24h!, 2) },
        " on ",
        { b: usdShort(gainer.volume) },
        " of 24h volume",
      ],
    });
  }
  for (const c of closedMoves.slice(0, 2)) {
    if (Math.abs(c.movePct) < 0.1) continue;
    facts.push({
      tone: c.movePct >= 0 ? "up" : "down",
      parts: [
        `${c.name} tokens moved `,
        { b: `${c.movePct >= 0 ? "+" : "−"}${pct(c.movePct, 2)}` },
        ` since the US regular session ended (${hhmm(c.closeAt)}), while the market was ${c.nowSession === "closed" ? "closed" : c.nowSession === "pre" ? "in pre-market" : "in after-hours"}`,
      ],
    });
  }
  const far = furthest[0];
  if (far && far.gapPct != null) {
    facts.push({
      tone: "neutral",
      parts: [
        `${shortName(far.display)} (${far.symbol}) trades `,
        { b: pct(far.gapPct, 2) },
        ` ${far.gapPct >= 0 ? "above" : "below"} the ${far.ticker ?? "stock"} share price, the widest gap among actively traded tokens`,
      ],
    });
  }
  facts.push({
    tone: "neutral",
    parts: [{ b: String(snap.up) }, " tokens up, ", { b: String(snap.down) }, " down, ", { b: usdShort(snap.volume) }, ` traded across ${snap.counts.total.toLocaleString("en-US")}`],
  });
  if (snap.tracking.n) {
    facts.push({
      tone: "neutral",
      parts: [{ b: `${snap.tracking.good} of ${snap.tracking.n}` }, " actively traded tokens were within 0.5% of the share price"],
    });
  }
  if (!snap.realAvailable) missing.push("share prices");

  return {
    date: storyDate(snap.fetchedAt),
    fetchedAt: snap.fetchedAt,
    headline,
    facts,
    gainers: m.gainers.slice(0, 3),
    losers: m.losers.slice(0, 3),
    closedMoves,
    furthest,
    basisDiffers,
    solana,
    tracking: { good: snap.tracking.good, n: snap.tracking.n },
    breadth: { up: snap.up, down: snap.down, total: snap.counts.total, volume: snap.volume },
    realAvailable: snap.realAvailable,
    missing,
  };
}

/** Short name, with the ticker when the name had to be shortened ("Direxion Daily (SOXL)"). */
function nameOf(g: Group): string {
  const short = shortName(g.name);
  return short !== g.name && g.ticker ? `${short} (${g.ticker})` : short;
}

function sessionWord(s: string): string {
  return s === "pre" ? "in pre-market" : s === "post" ? "after hours" : "today";
}

/** Plain-text form of a fact, for share text and alt text. */
export function factText(f: Fact): string {
  return f.parts.map((p) => (typeof p === "string" ? p : p.b)).join("");
}

// Cached entry points (unstable_cache; see src/lib/cache.ts).
export const getStory = cached(getStoryUncached, "getStory", 300);
