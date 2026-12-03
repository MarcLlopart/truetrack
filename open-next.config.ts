import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import doQueue from "@opennextjs/cloudflare/overrides/queue/do-queue";

/**
 * OpenNext on Cloudflare: incremental cache in R2 (needed for time-based
 * revalidation of "use cache" / cacheLife entries) and the Durable Object
 * queue that runs those revalidations. No tag cache: the app never calls
 * revalidateTag or revalidatePath.
 */
export default defineCloudflareConfig({
  incrementalCache: r2IncrementalCache,
  queue: doQueue,
});
