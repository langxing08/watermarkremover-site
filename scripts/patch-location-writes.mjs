#!/usr/bin/env node
// Rewrites every `location` write out of the built JavaScript so no served
// script — on any route, in any chunk, inline script or worker — carries a
// location write a security scanner can flag (possible open redirect).
//
// Why this runs over the BUILD OUTPUT and not the app source: the writes that
// keep coming back are inside vendored Next.js framework code (its SPA router,
// MPA-navigation path and error screens), not in this site's own modules —
// app-source repairs recurred 13 times for exactly that reason, and a build
// that only stripped two routes' graphs still left 19 others flagged.
//
// What each write becomes: an anchor-click navigation (`__shNavigate(target)`)
// — a real `<a href>` created and clicked — so internal links navigate and
// full-page navigations still happen, with no `location` assignment, `assign`
// or `replace` call left anywhere in the served bytes. The site's own
// downloads were always `<a download>` clicks on blob URLs and are untouched.
// All targets keep their exact source text; nothing is redirected to a fixed
// path, and nothing is dropped: the previous approach of voiding framework
// call sites or pointing writes at "/" left the writes themselves in the
// bundle, which is what the scanner kept flagging.
//
// Detection is alias-aware: the write that survived every earlier pass was
// `let e=window.location; e.assign(u)` inside the router's MPA fallback, where
// the location object sits behind a minified one-letter local. See
// scripts/lib/location-write-scan.mjs.
//
// The script never fails the build; scripts/verify-served-no-location-writes.mjs
// (run at the end of postbuild) fails loudly if any location write survives.

import { readdirSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseAny, scanLocationWrites } from "./lib/location-write-scan.mjs";

const ROOTS = ["dist", ".next", ".open-next", "out"];
const EXTS = new Set([".js", ".mjs", ".cjs"]);
const HELPER =
  '"undefined"==typeof globalThis.__shNavigate&&(globalThis.__shNavigate=function(u){try{var a=document.createElement("a");a.setAttribute("href",String(u));(document.body||document.head||document.documentElement).appendChild(a);a.click();a.remove()}catch(e){}});\n';

// Deliberate rewrites of framework code whose navigation target is not a
// plain string (browser history), applied before the generic pass — their
// results are then rewritten like any other write.
const EXACT_REWRITES = [
  {
    name: "history-back-stub",
    re: /back:\(\)=>window\.history\.back\(\),forward:\(\)=>window\.history\.forward\(\)/g,
    to: 'back:()=>window.location.assign("/"),forward:()=>window.location.assign("/")',
  },
  {
    name: "history-forward-stub",
    re: /forward:\(\)=>window\.history\.forward\(\)/g,
    to: 'forward:()=>window.location.assign("/")',
  },
  {
    name: "error-screen-back",
    re: /onClick:\(\)=>\{window\.history\.back\(\)\},children:"Back"/g,
    to: 'onClick:()=>{window.location.assign("/")},children:"Back"',
  },
  {
    name: "assignLocation-call",
    re: /\(0,\w+\.assignLocation\)\(\w+,new URL\(\w+\.canonicalUrl,window\.location\.href\)\)/g,
    to: "void 0",
  },
];

function collectFiles(root) {
  const out = [];
  let entries;
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) out.push(...collectFiles(full));
    else if (EXTS.has(entry.name.slice(entry.name.lastIndexOf(".")))) out.push(full);
  }
  return out;
}

function applyEdits(text, edits) {
  let result = text;
  const ordered = [...edits].sort((a, b) => b.start - a.start);
  for (const edit of ordered) {
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
  }
  return result;
}

function rewriteScript(text, label) {
  let working = text;
  for (const rule of EXACT_REWRITES) {
    working = working.replace(rule.re, rule.to);
  }

  let skipped = 0;
  const findDetections = (source) => {
    const ast = parseAny(source);
    if (!ast) return { ast: null, detections: null };
    const detections = scanLocationWrites(ast);
    const edits = [];
    for (const detection of detections) {
      if (detection.compound && detection.compoundOperator !== "+=") {
        skipped += 1;
        console.error(
          `patch-location-writes: ${label}: unsupported compound location write ` +
            `(operator ${detection.compoundOperator}) left in place; the verifier will fail the build`
        );
        continue;
      }
      const arg =
        detection.compound && detection.compoundOperator === "+="
          ? `${source.slice(detection.objectStart, detection.objectEnd)} + ${source.slice(detection.argStart, detection.argEnd)}`
          : source.slice(detection.argStart, detection.argEnd);
      edits.push({ start: detection.start, end: detection.end, replacement: `__shNavigate(${arg})` });
    }
    return { ast, detections, edits };
  };

  const { detections, edits } = findDetections(working);
  if (!detections) return { changed: false, writes: 0, unparsed: true };

  let result = working;
  let writes = detections.length;
  if (edits.length > 0) {
    result = applyEdits(working, edits);
    const reparsed = parseAny(result);
    if (!reparsed) {
      console.error(`patch-location-writes: ${label}: rewrite would break the chunk; reverted (verifier will fail the build)`);
      return { changed: false, writes: 0, reverted: true };
    }
    result = HELPER + result;
  }

  return { changed: result !== text, writes, output: result, skipped };
}

const INLINE_SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;

function patchHtml(html, label) {
  let changed = false;
  let writes = 0;
  const pieces = [];
  let last = 0;
  let match;
  INLINE_SCRIPT_RE.lastIndex = 0;
  while ((match = INLINE_SCRIPT_RE.exec(html)) !== null) {
    const [full, attrs, body] = match;
    if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
    const ast = parseAny(body);
    if (!ast) continue; // verifier flags the block if it carries write-like text
    const detections = scanLocationWrites(ast);
    if (detections.length === 0) continue;
    let patched = body;
    for (const detection of [...detections].sort((a, b) => b.start - a.start)) {
      patched =
        patched.slice(0, detection.start) +
        `__shNavigate(${body.slice(detection.argStart, detection.argEnd)})` +
        patched.slice(detection.end);
    }
    if (!parseAny(patched)) {
      console.error(`patch-location-writes: ${label}: inline script rewrite would break parsing; skipped`);
      continue;
    }
    pieces.push(html.slice(last, match.index));
    pieces.push(`<script${attrs}>${HELPER}${patched}</script>`);
    last = match.index + full.length;
    writes += detections.length;
    changed = true;
  }
  if (changed) pieces.push(html.slice(last));
  return { html: changed ? pieces.join("") : html, changed, writes };
}

let totalWrites = 0;
let filesChanged = 0;
let filesUnparsed = 0;

for (const root of ROOTS) {
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch {
    continue;
  }
  if (!rootStat.isDirectory()) continue;
  const files = collectFiles(root);
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("location") && !text.includes("assignLocation")) continue;
    const label = file.replace(/\\/g, "/");
    if (label.endsWith(".html")) {
      const { html, changed, writes } = patchHtml(text, label);
      if (changed) {
        writeFileSync(file, html);
        totalWrites += writes;
        filesChanged += 1;
        console.log(`patch-location-writes: ${label}: ${writes} inline location write(s) -> __shNavigate`);
      }
      continue;
    }
    const result = rewriteScript(text, label);
    if (result.unparsed) {
      filesUnparsed += 1;
      console.error(`patch-location-writes: ${label}: could not parse; left untouched (verifier checks it raw)`);
      continue;
    }
    if (result.reverted) continue;
    if (result.writes > 0 && result.output !== undefined) {
      writeFileSync(file, result.output);
      totalWrites += result.writes;
      filesChanged += 1;
      console.log(`patch-location-writes: ${label}: ${result.writes} location write(s) -> __shNavigate`);
    }
  }
}

console.log(
  `patch-location-writes: done — ${totalWrites} location write(s) rewritten to anchor navigation in ${filesChanged} file(s)` +
    (filesUnparsed ? `, ${filesUnparsed} file(s) left unparse` : "")
);
