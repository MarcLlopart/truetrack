import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { factText, type Story } from "../_data/story";
import { realPriceCredit } from "@/components/ui/attribution";

export const OG_SIZE = { width: 1200, height: 630 };

const COLOR = { up: "#0a7a35", down: "#c42b2b", neutral: "#80868f" } as const;
const MARK = { up: "▲", down: "▼", neutral: "◆" } as const;

// Both SIL Open Font License, vendored in src/app/story/_fonts.
const font = (file: string) => readFile(join(process.cwd(), "src/app/story/_fonts", file));

function longDate(date: string) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** 1200×630 share image of the story. Credits and data time are on the image so they survive reposts. */
export async function storyImage(story: Story | null, note?: string) {
  // A two-line headline leaves room for three bullets, a one-line one for four.
  const twoLines = !!story && story.headline.length > 40;
  const facts = story ? story.facts.slice(0, twoLines ? 3 : 4) : [];
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          fontFamily: "Sans",
          background: "#f4f5f7",
          padding: 36,
        }}
      >
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            background: "#ffffff",
            border: "1px solid #e4e6eb",
            borderRadius: 28,
            padding: "40px 48px 30px",
          }}
        >
          <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: 2, color: "#2f5be8", textTransform: "uppercase" }}>
            {story ? `${longDate(story.date)} · What moved` : "Daily story"}
          </div>
          <div
            style={{
              display: "flex",
              fontFamily: "Serif",
              fontSize: story && story.headline.length > 70 ? 44 : 52,
              lineHeight: 1.18,
              color: "#0d0f12",
              marginTop: 14,
              marginBottom: 26,
            }}
          >
            {story ? story.headline : (note ?? "Market data is unavailable right now.")}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {facts.map((f, i) => (
              <div key={i} style={{ display: "flex", fontSize: 24, color: "#545a64", lineHeight: 1.3 }}>
                <span style={{ color: COLOR[f.tone], width: 30, flexShrink: 0 }}>{MARK[f.tone]}</span>
                <span style={{ display: "flex" }}>{truncate(firstClause(factText(f)), 82)}</span>
              </div>
            ))}
          </div>
          <div
            style={{
              marginTop: "auto",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-end",
              borderTop: "1px solid #e4e6eb",
              paddingTop: 16,
              fontSize: 20,
              color: "#80868f",
            }}
          >
            <div style={{ display: "flex", fontSize: 30, fontWeight: 700, color: "#0d0f12" }}>
              true<span style={{ color: "#2f5be8" }}>track</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <span>Data provided by CoinGecko</span>
              <span>{realPriceCredit()}</span>
              <span>{story ? `As of ${story.fetchedAt.slice(11, 16)} UTC, ${story.date}` : ""}</span>
            </div>
          </div>
        </div>
      </div>
    ),
    {
      ...OG_SIZE,
      fonts: [
        { name: "Sans", data: await font("Geist-Regular.ttf"), weight: 400, style: "normal" },
        { name: "Serif", data: await font("SourceSerif4-SemiBold.ttf"), weight: 600, style: "normal" },
      ],
    },
  );
}

/** The image has room for one line per fact: keep its main clause ("…; the real X is …" and ", while …" are dropped). */
function firstClause(s: string) {
  return s.split("; ")[0].split(", while ")[0].split(", the widest")[0];
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}
