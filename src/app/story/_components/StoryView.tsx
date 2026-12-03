import Link from "next/link";

import { shortIssuer, signedPct, usdCompact, utcTime } from "@/components/ui/fmt";
import { Change, COINGECKO_URL, GapBadge, SourceLine } from "@/components/ui/truth";

import { shortName } from "../../_data/snapshot";
import { factText, type Fact, type Story } from "../_data/story";
import { ShareButtons } from "./ShareButtons";
import styles from "./story.module.css";
import { realPriceCredit } from "@/components/ui/attribution";

const MARK: Record<Fact["tone"], string> = { up: "▲", down: "▼", neutral: "◆" };

export function longDate(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function StoryCard({ story }: { story: Story }) {
  return (
    <article className={styles.card} aria-labelledby="story-headline">
      <div className={styles.date}>{longDate(story.date)} · What moved</div>
      <h1 id="story-headline" className={styles.headline}>
        {story.headline}
      </h1>
      <ul className={styles.facts}>
        {story.facts.map((f, i) => (
          <li key={i}>
            <span className={`${styles.mark} ${styles[f.tone]}`} aria-hidden>
              {MARK[f.tone]}
            </span>
            <span>
              {f.parts.map((p, j) => (typeof p === "string" ? <span key={j}>{p}</span> : <b key={j}>{p.b}</b>))}
            </span>
          </li>
        ))}
      </ul>
      <div className={styles.foot}>
        <div>
          <span className={styles.logo}>
            true<i>track</i>
          </span>
          <br />
          /story/{story.date}
        </div>
        <div style={{ textAlign: "right" }}>
          <a href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">
            Data provided by CoinGecko
          </a>
          <br />
          {realPriceCredit()}
          <br />
          As of {utcTime(story.fetchedAt)}
        </div>
      </div>
    </article>
  );
}

export function StoryView({ story }: { story: Story }) {
  const path = `/story/${story.date}`;
  const shareText = `${story.headline} ${story.facts.slice(0, 2).map(factText).join(". ")}.`;
  return (
    <div className={styles.layout}>
      <div>
        <StoryCard story={story} />
        <ShareButtons path={path} text={shareText} imagePath="/story/opengraph-image" />
        <p className="muted small" style={{ marginTop: 10 }}>
          Every line is built from the numbers below; nothing here is news or a forecast. Moves are 24h changes of
          the tokens on Solana unless stated.
        </p>
      </div>

      <div className="stack">
        <div className="card card-pad">
          <h2 style={{ fontSize: 16 }}>Biggest moves</h2>
          <p className="muted small" style={{ marginBottom: 6 }}>
            Stocks with at least $1M of 24h token volume, by their most traded token
          </p>
          {[...story.losers, ...story.gainers]
            .filter((g, i, all) => all.findIndex((x) => x.key === g.key) === i)
            .sort((a, b) => Math.abs(b.lead.change24h ?? 0) - Math.abs(a.lead.change24h ?? 0))
            .slice(0, 6)
            .map((g) => (
              <Link key={g.key} href={`/asset/${g.lead.id}`} className={styles.row}>
                <span>
                  <b>{shortName(g.name)}</b>{" "}
                  <span className="muted small">
                    {g.lead.symbol} · {shortIssuer(g.lead.issuer)}
                  </span>
                </span>
                <span className={styles.num}>
                  <Change pct={g.lead.change24h} chip />
                </span>
              </Link>
            ))}
        </div>

        <div className="card card-pad">
          <h2 style={{ fontSize: 16 }}>While the US market was closed</h2>
          {story.closedMoves.length ? (
            <>
              <p className="muted small" style={{ marginBottom: 6 }}>
                Token price change since the last regular-session hour (CoinGecko hourly prices)
              </p>
              {story.closedMoves.map((c) => (
                <Link key={c.rwaId} href={`/asset/${c.leadId}`} className={styles.row}>
                  <span>
                    <b>{c.name}</b>{" "}
                    <span className="muted small">
                      since {utcTime(c.closeAt)}
                      {c.gapNowPct != null ? ` · ${signedPct(c.gapNowPct)} vs real (${c.nowSession === "pre" ? "pre-market" : "after hours"})` : ""}
                    </span>
                  </span>
                  <Change pct={c.movePct} chip />
                </Link>
              ))}
            </>
          ) : (
            <p className="ink2 small" style={{ marginTop: 6 }}>
              {story.missing.includes("closed-market")
                ? "Hourly prices are unavailable right now."
                : "The US market is in its regular session, so there is no closed-market move to report."}
            </p>
          )}
        </div>

        <div className="card card-pad">
          <h2 style={{ fontSize: 16 }}>Furthest from the real price</h2>
          {story.furthest.length ? (
            story.furthest.map((r) => (
              <Link key={r.id} href={`/asset/${r.id}`} className={styles.row}>
                <span>
                  <b>{shortName(r.display)}</b> <span className="muted small">{r.symbol}</span>
                </span>
                <GapBadge gapPct={r.gapPct} basisDiffers={r.basisDiffers} />
              </Link>
            ))
          ) : (
            <p className="ink2 small" style={{ marginTop: 6 }}>
              Real stock prices are unavailable right now, so no gaps are shown.
            </p>
          )}
          {story.basisDiffers ? (
            <p className="muted small" style={{ marginTop: 8 }}>
              {story.basisDiffers} liquid {story.basisDiffers === 1 ? "token is" : "tokens are"} priced on a different
              basis from one share (for example after a split), so no gap is shown for them.
            </p>
          ) : null}
        </div>

        {story.solana.length ? (
          <div className="card card-pad">
            <h2 style={{ fontSize: 16 }}>On Solana</h2>
            <p className="muted small" style={{ marginBottom: 6 }}>
              24h trading in each token&apos;s largest Solana DEX pools (CoinGecko onchain)
            </p>
            {story.solana.map((s) => (
              <Link key={s.tokenId} href={`/asset/${s.tokenId}`} className={styles.row}>
                <span>
                  <b>{s.name}</b> <span className="muted small">{s.symbol}</span>
                </span>
                <span className={`small ${styles.num}`}>
                  <b>{usdCompact(s.volume24hUsd)}</b> · {s.trades24h.toLocaleString("en-US")} trades · {s.pools} pools
                </span>
              </Link>
            ))}
          </div>
        ) : null}

        <SourceLine at={story.fetchedAt} real extra="onchain pools: CoinGecko" />
      </div>
    </div>
  );
}
