import { connection } from "next/server";

import { OG_SIZE, storyImage } from "../_components/og";
import { getStory } from "../_data/story";

export const alt = "truetrack daily story: what moved in tokenised stocks on Solana, with data from CoinGecko";
export const size = OG_SIZE;
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ date: string }> }) {
  await connection();
  const { date } = await params;
  try {
    const story = await getStory();
    if (date !== story.date) return storyImage(null, "This day's story is not archived.");
    return await storyImage(story);
  } catch (error) {
    console.error("Story image: build failed", error);
    return storyImage(null, "Market data is unavailable right now.");
  }
}
