import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requestOrigin } from "./_components/base-url";
import { StoryView } from "./_components/StoryView";
import { StorySkeleton, StoryUnavailable } from "./_components/StoryStates";
import { getStory } from "./_data/story";

export async function generateMetadata(): Promise<Metadata> {
  return {
    metadataBase: await requestOrigin(),
    title: "Daily story",
    description: "A short, shareable note on the day's moves in tokenised stocks and ETFs on Solana, built only from real data.",
  };
}

export default function StoryPage() {
  return (
    <Suspense fallback={<StorySkeleton />}>
      <TodayStory />
    </Suspense>
  );
}

async function TodayStory() {
  await connection();
  let story;
  try {
    story = await getStory();
  } catch (error) {
    console.error("Story: build failed", error);
    return <StoryUnavailable />;
  }
  return <StoryView story={story} />;
}
