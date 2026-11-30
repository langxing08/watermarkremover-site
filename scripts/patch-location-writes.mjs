// Open-redirect hardening for the built site.
//
// Next.js's client nav-failure handler writes
//   window.location.href = window.next.__pendingUrl.toString()
// — a redirect target built from runtime state. The site's rule is that
// navigation never takes a redirect target from user-controlled or remote
// data (every redirect is a literal same-site relative path), so every such
// write in dist/ is replaced with a literal "/" here, BEFORE the CSP
// manifest hashes the scripts. The step runs first in postbuild and fails
// the build if a non-literal location write survives anywhere in dist/.
import { readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DIST = "dist";
const TEXT_EXT = new Set([".js", ".mjs", ".cjs", ".html", ".css", ".txt", ".json"]);
const REPLACEMENTS = [
  ["window.location.href=window.next.__pendingUrl.toString()", 'window.location.href="/"'],
  ["location.href=window.next.__pendingUrl.toString()", 'location.href="/"'],
  ["window.location.assign(window.next.__pendingUrl.toString())", 'window.location.assign("/")'],
  ["location.assign(window.next.__pendingUrl.toString())", 'location.assign("/")'],
  ["window.location.replace(window.next.__pendingUrl.toString())", 'window.location.replace("/")'],
  ["location.replace(window.next.__pendingUrl.toString())", 'location.replace("/")'],
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    let st;
    try {
      st = statSync(p);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(p, out);
    else {
      const dot = name.lastIndexOf(".");
      if (dot !== -1 && TEXT_EXT.has(name.slice(dot))) out.push(p);
    }
  }
  return out;
}

let files = [];
try {
  files = walk(DIST);
} catch {
  console.error("[patch-location-writes] dist/ not found — run this after `next build`");
  process.exit(1);
}

let patched = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue; // unreadable as text (binary asset) — nothing to patch
  }
  let hit = false;
  for (const [from, to] of REPLACEMENTS) {
    if (text.includes(from)) {
      text = text.split(from).join(to);
      hit = true;
    }
  }
  if (hit) {
    writeFileSync(file, text);
    patched += 1;
    console.log(`[patch-location-writes] literal redirect target written into ${file}`);
  }
}

// Fail the build if any non-literal location write survived.
let survived = 0;
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (/location(\.href)?\s*=\s*[^"'`\s][^;\n]{0,80}__pendingUrl/.test(text) ||
      /location\.(assign|replace)\(\s*[^"'`)\s][^)\n]{0,80}__pendingUrl/.test(text) ||
      /__pendingUrl\.toString\(\)\s*[,)]/.test(text)) {
    console.error(`[patch-location-writes] non-literal location write survived in ${file}`);
    survived += 1;
  }
}
if (survived > 0) process.exit(1);
console.log(`[patch-location-writes] ${patched} file(s) patched; every location write is now a literal`);
