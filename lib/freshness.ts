import { execSync } from "node:child_process";

// The freshness date the footer states ("Updated <time>"): the UTC day of the
// newest commit that touched the site's own source — i.e. the day its content
// last changed — with the build day as fallback when git is unavailable
// (tarball builds). A configured value (config.contentRevised) wins if one is
// ever pinned. Computed at build, server-side only: node:child_process, so
// only PageRenderer (a server component) imports this; the client footer just
// receives the finished string as a prop.
let cached: string | null = null;
export function freshnessDate(configured?: string | null): string {
  if (cached) return cached;
  let iso = typeof configured === "string" ? configured : "";
  if (!iso) {
    try {
      const out = execSync("git log -1 --format=%cI -- app components content lib", {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      }).trim();
      iso = out.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? "";
    } catch {
      iso = "";
    }
  }
  cached = iso || new Date().toISOString().slice(0, 10);
  return cached;
}
