import type { ActionsJson } from "@solana/actions-spec";

import { actionJson, actionOptions } from "@/lib/actions";

/**
 * /actions.json: tells Blink clients which site URLs have Solana Actions.
 * Sharing truetrack.../asset/<id> unfurls into that asset's Blink.
 */
export function GET() {
  const body: ActionsJson = {
    rules: [
      { pathPattern: "/asset/*", apiPath: "/api/actions/asset/*" },
      // Today's story only: dated archive pages would otherwise show today's movers.
      { pathPattern: "/story", apiPath: "/api/actions/story" },
      { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" },
    ],
  };
  return actionJson(body);
}

export const OPTIONS = actionOptions;
