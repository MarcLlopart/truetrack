import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { requestOrigin } from "../_components/base-url";
import { StoryNotArchived, StorySkeleton, StoryUnavailable } from "../_components/StoryStates";
import { longDate, StoryView } from "../_components/StoryView";
import { getStory } from "../_data/story";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function generateMetadata({ params }: PageProps<"/story/[date]">): Promise<Metadata> {
  const { date } = await params;
  return {
    metadataBase: await requestOrigin(),
    title: DATE.test(date) ? `Daily story, ${longDate(date)}` : "Daily story",
    description: "What moved in tokenised stocks and ETFs on Solana today.",
  };
}

/** Dated permalink. Only the current day can be shown: stories are built from live data and not archived. */
export default function DatedStoryPage({ params }: PageProps<"/story/[date]">) {
  return (
    <Suspense fallback={<StorySkeleton />}>
      <DatedStory params={params} />
    </Suspense>
  );
}

async function DatedStory({ params }: Pick<PageProps<"/story/[date]">, "params">) {
  await connection();
  const { date } = await params;
  let story;
  try {
    story = await getStory();
  } catch (error) {
    console.error("Story: build failed", error);
    return <StoryUnavailable />;
  }
  if (!DATE.test(date) || date !== story.date) {
    return (
      <>
        {DATE.test(date) ? <StoryNotArchived date={date} today={story.date} /> : null}
        <StoryView story={story} />
      </>
    );
  }
  return <StoryView story={story} />;
}
