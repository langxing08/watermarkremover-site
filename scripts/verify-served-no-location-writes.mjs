// verify-served-no-location-writes.mjs — runs at the END of every build (postbuild).
//
// Zero-tolerance check of the SERVED bundle: no script that a visitor can receive
// may contain a `location` write of ANY form — direct or aliased receiver, literal
// or non-literal target. Navigation is carried by the site's own anchor-click
// helper (`__shNavigate`), which scripts/patch-location-writes.mjs writes in.
//
// Scanned surface (the page's script graph on every route):
//   - every .js/.mjs/.cjs under the served root (chunks, workers, runtime glue)
//   - every inline <script> block of every .html route
// plus a per-route report of which served scripts each route's script graph pulls.
//
// Exit 1 if any location write remains (or a file that carries a raw write-ish
// pattern cannot be parsed) — the build fails loudly instead of serving flagged JS.

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseAny, scanLocationWrites, RAW_WRITE_PATTERNS } from "./lib/location-write-scan.mjs";

// The lib's API is parseAny + scanLocationWrites; wrap it into the
// `{ detections }` shape this file uses, `null` meaning "could not parse".
function findDetections(text) {
  const ast = parseAny(text);
  if (!ast) return { detections: null };
  return { detections: scanLocationWrites(ast) };
}

const ROOT = process.argv[2] ?? "dist";

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const allFiles = walk(ROOT);
const scriptFiles = allFiles.filter((f) => /\.(js|mjs|cjs)$/i.test(f));
const htmlFiles = allFiles.filter((f) => /\.html?$/i.test(f));

let failures = 0;
let unparsedClean = 0;

function fail(msg) {
  failures += 1;
  console.error(`verify-served-no-location-writes: FAIL ${msg}`);
}

function context(text, start, end) {
  const a = Math.max(0, start - 55);
  const b = Math.min(text.length, end + 55);
  return text.slice(a, b).replace(/\s+/g, " ");
}

for (const file of scriptFiles) {
  const label = relative(ROOT, file).split(sep).join("/");
  const text = readFileSync(file, "utf8");
  const { detections } = findDetections(text);
  if (detections === null) {
    const rawHit = RAW_WRITE_PATTERNS.some((re) => re.test(text));
    if (rawHit) fail(`${label}: unparseable script contains a raw location-write pattern`);
    else unparsedClean += 1;
    continue;
  }
  for (const d of detections) {
    fail(
      `${label}: ${d.kind}${d.compound ? " (compound)" : ""} @${d.start}: ${context(text, d.start, d.end)}`,
    );
  }
}

// Inline scripts of every html route.
const inlineBlock = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
for (const file of htmlFiles) {
  const label = relative(ROOT, file).split(sep).join("/");
  const html = readFileSync(file, "utf8");
  let m;
  let blocks = 0;
  let writeBlocks = 0;
  inlineBlock.lastIndex = 0;
  while ((m = inlineBlock.exec(html)) !== null) {
    const attrs = m[1] ?? "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    blocks += 1;
    const body = m[2];
    const bodyStart = m.index + m[0].indexOf(">") + 1;
    const { detections } = findDetections(body);
    if (detections === null) {
      const rawHit = RAW_WRITE_PATTERNS.some((re) => re.test(body));
      if (rawHit) fail(`${label}: unparseable inline script contains a raw location-write pattern`);
      continue;
    }
    for (const d of detections) {
      fail(
        `${label}: inline script ${d.kind}${d.compound ? " (compound)" : ""} @${bodyStart + d.start}: ${context(html, bodyStart + d.start, bodyStart + d.end)}`,
      );
    }
  }
  if (blocks > 0) writeBlocks += 1;
}

// Every OTHER text file the preview serves (flight .txt payloads, .json
// manifests, .webmanifest, .xml sitemap/robots, .svg, .map): no
// location-write pattern may appear in any byte a visitor can receive.
// These files are data, so the raw patterns are the right check — a path
// like "/remove-location-from-photo/" cannot match them (every pattern
// requires a write shape: `location.href =`, `location.assign(`, …).
const dataExt = /\.(txt|json|webmanifest|xml|svg|csv|map)$/i;
let dataFiles = 0;
for (const file of allFiles) {
  if (scriptFiles.includes(file) || htmlFiles.includes(file)) continue;
  if (!dataExt.test(file)) continue;
  dataFiles += 1;
  const label = relative(ROOT, file).split(sep).join("/");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  for (const re of RAW_WRITE_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(text);
    if (m) {
      fail(
        `${label}: served data file matches raw location-write pattern /${re.source}/: ${context(text, m.index, m.index + m[0].length)}`,
      );
    }
  }
}

// Per-route script graph report: which served scripts each route pulls.
const scriptRoutes = new Map();
for (const file of htmlFiles) {
  const label = relative(ROOT, file).split(sep).join("/");
  const html = readFileSync(file, "utf8");
  const srcs = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((mm) => mm[1]);
  for (const s of srcs) {
    if (!s.startsWith("/")) continue;
    const arr = scriptRoutes.get(s) ?? [];
    arr.push(label);
    scriptRoutes.set(s, arr);
  }
}

console.log(
  `verify-served-no-location-writes: root=${ROOT} scripts=${scriptFiles.length} (unparsed-clean=${unparsedClean}) routes=${htmlFiles.length} data-files=${dataFiles} graph-scripts=${scriptRoutes.size}`,
);

if (failures > 0) {
  console.error(`verify-served-no-location-writes: ${failures} served location write(s) remain — build must not ship this bundle.`);
  process.exit(1);
}
console.log("verify-served-no-location-writes: OK — no served script or data file contains a location write.");
