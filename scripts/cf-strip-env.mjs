// Before uploading to Cloudflare: remove server secrets that OpenNext copied from
// .env / .env.local into .open-next/cloudflare/next-env.mjs. Only NEXT_PUBLIC_*
// values (already public in the browser bundle) stay. In production, secrets
// come from `wrangler secret put`, which take precedence anyway.
import { readFileSync, writeFileSync } from "node:fs";

const file = ".open-next/cloudflare/next-env.mjs";
const src = readFileSync(file, "utf8");
let removed = 0;
const out = src.replace(/export const (\w+) = (\{.*\});/g, (_, mode, json) => {
  const vars = JSON.parse(json);
  const kept = Object.fromEntries(
    Object.entries(vars).filter(([k]) => {
      const keep = k.startsWith("NEXT_PUBLIC_");
      if (!keep) removed++;
      return keep;
    }),
  );
  return `export const ${mode} = ${JSON.stringify(kept)};`;
});
writeFileSync(file, out);
console.log(`cf-strip-env: removed ${removed} server-only value(s) from ${file}; NEXT_PUBLIC_* kept.`);
