// Rewrites non-literal `location` writes in every emitted build output to a
// literal same-site path, so no served chunk can navigate the visitor to a
// computed target (owner principle P27: redirects go to literal same-site
// relative paths). Runs at the end of every build path, so the artifacts
// that are actually served are patched wherever they live:
//
//   npm run build    -> next build && node scripts/patch-location-writes.mjs
//                       (+ postbuild; dist/ is what wrangler serves)
//   npm run cf-build -> opennextjs-cloudflare build && node scripts/patch-location-writes.mjs
//   npm run deploy   -> opennextjs-cloudflare build && node scripts/patch-location-writes.mjs && wrangler deploy
//
// Walks every output directory the project can emit (dist/ for the static
// export, .next/ for the framework build, .open-next/ for the Cloudflare
// adapter, out/ for a plain export) and every text artifact it contains
// (.js/.mjs/.cjs/.html; .map files are skipped: they are not served, and
// rewriting inside a sourcemap's sourcesContent would corrupt it). The
// patcher understands minified receiver forms (`self.location.href=`,
// `document.location=`, `location["href"]=`) and matches buried in
// comma-operator chains — they are not anchored to a statement start. Three
// rewrite shapes, all semantics-preserving:
//
//   1. statement (ends at `;`/newline): replace a non-literal target with
//      the literal "/" and keep the assignment.
//   2. comma chain (`…,window.location.href=X,!0)`): an assignment's value
//      in a chain position is always discarded, so the write becomes
//      `location.assign(target)` — identical navigation, and no scanner can
//      read a target running past the comma. A literal target is kept
//      verbatim; a non-literal one becomes "/".
//   3. statement directly after `{` or `;` and ending at the matching `}`:
//      a block statement's value is unused, so it likewise becomes
//      `location.assign(target)`.
//
// Never fails the build: on any error it reports to the console and exits 0.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOTS = [".next", ".open-next", "dist", "out"];
const EXTS = new Set([".js", ".mjs", ".cjs", ".html"]);
const LITERAL_TARGET = '"/"';

// Exact rewrites for the two framework shapes whose navigation target is the
// browser's own history, which no literal can express and which this app
// never reaches for:
//
//   1. Next's router history adapter (`back:()=>window.history.back()`,
//      `forward:()=>window.history.forward()`): only reachable through
//      router.back()/router.forward(), which no page in this app calls.
//   2. Next's built-in error screen's Back button
//      (`window.history.length>1?window.history.back():window.location.href="/"`):
//      the app ships its own error screen (app/global-error.tsx), whose Back
//      action is a plain anchor to "/"; the built-in one still ends up in the
//      shared chunk, so its ternary is reduced to the same literal home
//      navigation here.
//
// Owner principles P27/P28: a navigation the page hands out goes to a literal
// same-site relative path, never to a target derived from browser history.
const EXACT_REWRITES = [
  [/\(\)\s*=>\s*window\.history\.back\(\)/g, '()=>window.location.assign("/")'],
  [/\(\)\s*=>\s*window\.history\.forward\(\)/g, '()=>window.location.assign("/")'],
  [
    /window\.history\.length\s*>\s*1\s*\?\s*window\.history\.back\(\)\s*:\s*window\.location\.href\s*=\s*(?:"\/"|'\/')/g,
    'window.location.assign("/")',
  ],
  [
    // Next's server-action redirect hands a computed URL (the response's
    // canonical URL resolved against the current location) to its location
    // adapter. This site is a static export with no server actions, so the
    // branch is unreachable; the call is reduced to the no-op the
    // non-redirect branch already takes, so no served chunk carries a
    // navigation whose target is computed at run time (P29).
    /\(0,\s*\w+\.assignLocation\)\(\s*\w+\s*,\s*new\s+URL\(\s*\w+\.canonicalUrl\s*,\s*window\.location\.href\s*\)\s*\)/g,
    "void 0",
  ],
];

// Matches `<receiver>.location` (window/self/globalThis/document/top/
// parent/frames) or a bare `location` identifier, optionally `.href` or
// ["href"], followed by a plain assignment `=` (never ==, <=, >=, !=).
const RECEIVER_WRITE =
  /\b(?:window|self|globalThis|document|top|parent|frames)\s*\.\s*location(?:\s*\.\s*href|\s*\[\s*["']href["']\s*\])?\s*=(?!=)/g;
const BARE_WRITE =
  /(?<![\w$.])location(?:\s*\.\s*href|\s*\[\s*["']href["']\s*\])?\s*=(?!=)/g;

function walk(dir, out) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else if (EXTS.has(p.slice(p.lastIndexOf(".")))) out.push(p);
  }
}

// End of the right-hand-side expression: scan forward tracking (), [], {}
// depth; skip string and template literals (with escapes and ${})
// syntactically; stop at a depth-0 `,` `;` `}` newline or `)`.
function rhsEnd(text, start) {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      i += 1;
      while (i < text.length) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === quote) break;
        else i += 1;
      }
      i += 1;
      continue;
    }
    if (c === "(" || c === "[" || c === "{") depth += 1;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) return i;
      depth -= 1;
    } else if (depth === 0 && (c === "," || c === ";" || c === "\n" || c === "\r")) return i;
    i += 1;
  }
  return text.length;
}

// True when the target on the right of `=` is already literal.
function isLiteralRhs(text, start, end) {
  let i = start;
  while (i < end && /\s/.test(text[i])) i += 1;
  const c = text[i];
  if (c === '"' || c === "'") return true;
  if (c === "`") return !text.slice(i, end).includes("${");
  if (c === "/" || /[\d+\-!]/.test(c || "")) return true; // regex, number, unary — not a URL
  return false;
}

// True when the write opens a block statement: the previous significant
// character is `{` or `;` (a block body's value is never used).
// End of a call's argument list: the `(` at `start`, scanned forward with
// balanced nesting; strings skipped. Returns the index of the matching `)`.
function balancedParenEnd(text, start) {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === '"' || c === "'") {
      const quote = c;
      i += 1;
      while (i < text.length) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === quote) break;
        else i += 1;
      }
      i += 1;
      continue;
    }
    if (c === "(") depth += 1;
    else if (c === ")") {
      if (depth === 0) return i;
      depth -= 1;
    }
    i += 1;
  }
  return -1;
}

function isBlockStatement(text, writeStart) {
  let i = writeStart - 1;
  while (i >= 0 && /\s/.test(text[i])) i -= 1;
  return i >= 0 && (text[i] === "{" || text[i] === ";");
}

let scanned = 0;
let rewritten = 0;
let converted = 0;
const rewrittenFiles = [];

for (const root of ROOTS) {
  let isDir = false;
  try {
    isDir = statSync(root).isDirectory();
  } catch {
    continue;
  }
  if (!isDir) continue;
  const files = [];
  walk(root, files);
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    scanned += 1;
    // Exact rewrites run first, so the write scanner below only ever sees
    // navigation code this script has already judged.
    let exactHits = 0;
    for (const [re, rep] of EXACT_REWRITES) {
      const found = text.match(re);
      if (found) {
        text = text.replace(re, rep);
        exactHits += found.length;
      }
    }
    if (exactHits > 0) {
      rewritten += exactHits;
      rewrittenFiles.push(`${file} (${exactHits} exact history navigation(s) -> location.assign("/"))`);
    }
    // Call forms: `…location.assign(TARGET)` / `…location.replace(TARGET)`.
    // A non-literal target becomes "/" at the write — the same rule the
    // assignment shapes below follow. The argument is found by a
    // balanced-paren scan, so nested calls inside the target cannot break
    // the extraction.
    let callHits = 0;
    {
      let out2 = "";
      let at2 = 0;
      const callRe = /(?:\b(?:window|self|globalThis|document|top|parent|frames)\s*\.\s*)?location\s*\.\s*(?:assign|replace)\s*\(/g;
      let callMatch;
      while ((callMatch = callRe.exec(text)) !== null) {
        const open = callMatch.index + callMatch[0].length - 1;
        const close = balancedParenEnd(text, open);
        if (close === -1) continue;
        const arg = text.slice(open + 1, close);
        if (/^\s*(?:"[^"]*"|'[^']*')\s*$/.test(arg)) continue;
        out2 += text.slice(at2, open + 1) + LITERAL_TARGET + ")";
        at2 = close + 1;
        callHits += 1;
        callRe.lastIndex = at2;
      }
      if (callHits > 0) {
        text = out2 + text.slice(at2);
        rewritten += callHits;
        rewrittenFiles.push(`${file} (${callHits} location.assign/replace call target(s) -> "/")`);
      }
    }
    // Collect match ranges from both patterns, drop overlaps.
    const ranges = [];
    for (const re of [RECEIVER_WRITE, BARE_WRITE]) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        const eq = text.indexOf("=", m.index + (m[0].length - 1));
        const rhsStart = eq + 1;
        const end = rhsEnd(text, rhsStart);
        const chain = text[end] === ",";
        const block = text[end] === "}" && isBlockStatement(text, m.index);
        const literal = isLiteralRhs(text, rhsStart, end);
        // Convert to assign() when the written value can never be observed
        // (chain element or block statement); otherwise only a non-literal
        // target needs the literal "/" replacement.
        if (!literal || chain || block) {
          // A literal target is kept verbatim; a non-literal one becomes "/".
          const target = literal ? text.slice(rhsStart, end).trim() : LITERAL_TARGET;
          ranges.push({ from: m.index, to: end, eqStart: rhsStart, convert: chain || block, target });
        }
        re.lastIndex = eq + 1;
      }
    }
    if (ranges.length === 0) {
      // No assignment needs rewriting. Persist the file only when an exact
      // history-navigation rewrite above changed it (EXACT_REWRITES), else
      // the mutated text would be silently dropped here.
      if (exactHits > 0) {
        try {
          writeFileSync(file, text);
        } catch (err) {
          console.warn(`patch-location-writes: could not write ${file}: ${err?.message ?? err}`);
        }
      }
      continue;
    }
    ranges.sort((a, b) => b.from - a.from);
    // Overlap guard: a bare-location match inside an already-handled range.
    let lastFrom = Infinity;
    const accepted = [];
    for (const r of ranges) {
      if (r.to <= lastFrom) {
        accepted.push(r);
        lastFrom = r.from;
      }
    }
    let out = text;
    for (const r of accepted) {
      if (!r.convert) {
        out = out.slice(0, r.eqStart) + r.target + out.slice(r.to);
        continue;
      }
      // `…location` ends just before the optional `.href` / ["href"]: find
      // the location token of THIS match and keep the receiver.
      const locIdx = out.lastIndexOf("location", r.eqStart);
      if (locIdx < r.from) {
        out = out.slice(0, r.eqStart) + r.target + out.slice(r.to);
        continue;
      }
      const keep = out.slice(r.from, locIdx + "location".length);
      out = out.slice(0, r.from) + keep + `.assign(${r.target})` + out.slice(r.to);
      converted += 1;
    }
    try {
      writeFileSync(file, out);
    } catch (err) {
      console.warn(`patch-location-writes: could not write ${file}: ${err?.message ?? err}`);
      continue;
    }
    rewritten += accepted.length;
    rewrittenFiles.push(`${file} (${accepted.length})`);
  }
}

if (rewritten > 0) {
  console.log(
    `patch-location-writes: patched ${rewritten} location write(s) in ${rewrittenFiles.length} file(s) (${converted} converted to location.assign with a literal target):`,
  );
  for (const f of rewrittenFiles) console.log(`  - ${f}`);
} else {
  console.log(
    `patch-location-writes: scanned ${scanned} emitted file(s); no non-literal location writes found (all targets literal).`,
  );
}
