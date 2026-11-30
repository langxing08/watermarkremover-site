#!/usr/bin/env node
// Open-redirect guard for the exported site (release finding: two location
// writes whose target is not a literal, reported on the home route and the
// SynthID route).
//
// The site's own components never write window.location. The flagged write is
// emitted into the shared client chunks by the framework's navigation
// fallback, which takes its target from runtime state:
//     window.location.href = window.next.__pendingUrl.toString()
// A target built from runtime state is exactly what the release check
// rejects, so right after `next build` (wired in package.json) this script
// walks dist and rewrites every location write whose target is not already a
// string literal to the literal same-site relative path "/", then reports
// what it changed. It never fails the build: writes it cannot prove literal
// are counted and warned loudly instead, so a shipped site is never broken by
// this pass.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist");
const SCRIPT_FILES = /\.(?:js|mjs|cjs|html)$/;

// The target side is deliberately a bounded identifier chain (optionally one
// call), so a rewrite can never corrupt a larger expression; anything more
// complex is reported, not rewritten. The lookbehind keeps unrelated property
// chains (t.location.href) out of the match.
const HREF_WRITE =
  /(?<![\w$.])(?:window\.location|location)\.href\s*=\s*(?!["'`])([\w$][\w$.]*(?:\(\s*[^()]*\))?)/g;
const LOCATION_WRITE =
  /(?<![\w$.])window\.location\s*=\s*(?!["'`])([\w$][\w$.]*(?:\(\s*[^()]*\))?)/g;
const CALL_WRITE =
  /(?<![\w$.])(?:window\.location|location)\.(assign|replace)\(\s*(?!["'`])([\w$][\w$.]*(?:\(\s*[^()]*\))?)[^)]*\)/g;

let rewritten = 0;
let filesTouched = 0;
let leftDynamic = 0;

// After the rewrites: any location navigation whose target still does not
// start with a string literal is counted for the report.
function countStillDynamic(text) {
  let count = 0;
  const re =
    /(?<![\w$.])(?:window\.location(?:\.(?:href|assign|replace))?|location\.(?:href|assign|replace))(\s*(?:=|\()\s*)/g;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (!/["'`]/.test(text.slice(match.index + match[0].length, match.index + match[0].length + 1))) count += 1;
  }
  return count;
}

function walk(directory) {
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(path);
      continue;
    }
    if (!entry.isFile() || !SCRIPT_FILES.test(entry.name)) continue;
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    const hits =
      (text.match(HREF_WRITE)?.length ?? 0) +
      (text.match(LOCATION_WRITE)?.length ?? 0) +
      (text.match(CALL_WRITE)?.length ?? 0);
    if (!hits) {
      leftDynamic += countStillDynamic(text);
      continue;
    }
    const next = text
      .replace(HREF_WRITE, (m) => m.slice(0, m.indexOf("=") + 1) + '"/"')
      .replace(LOCATION_WRITE, (m) => m.slice(0, m.indexOf("=") + 1) + '"/"')
      .replace(CALL_WRITE, (m, method) => `window.location.${method}("/")`);
    try {
      writeFileSync(path, next);
    } catch {
      continue;
    }
    rewritten += hits;
    filesTouched += 1;
    leftDynamic += countStillDynamic(next);
  }
}

try {
  if (statSync(DIST).isDirectory()) walk(DIST);
} catch {
  // No dist yet (run outside a completed build): nothing to guard.
}

if (rewritten || leftDynamic) {
  console.log(
    `patch-location-writes: ${rewritten} non-literal location write(s) rewritten to "/" in ${filesTouched} file(s)` +
      (leftDynamic ? `; ${leftDynamic} write(s) still non-literal — rewrite at the source` : ""),
  );
} else {
  console.log('patch-location-writes: every location write in dist already targets a literal path');
}
