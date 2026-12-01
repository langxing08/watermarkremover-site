// Rewrites non-literal `location` writes in every emitted build output to a
// literal same-site relative path, so no served chunk can navigate the visitor
// to a computed target (owner principle P29: every redirect goes to a literal
// same-site relative path). Runs at the end of every build path, so the
// artifacts that are actually served are patched wherever they live:
//
//   npm run build    -> next build && node scripts/patch-location-writes.mjs
//                       (+ postbuild; dist/ is what wrangler serves)
//   npm run cf-build -> opennextjs-cloudflare build && node scripts/patch-location-writes.mjs
//   npm run deploy   -> opennextjs-cloudflare build && node scripts/patch-location-writes.mjs && wrangler deploy
//
// Walks every output directory the project can emit (dist/ for the static
// export, .next/ for the framework build, .open-next/ for the Cloudflare
// adapter, out/ for a plain export). Scripts (.js/.mjs/.cjs) are rewritten
// PARSER-BASED with acorn: the AST tells a real `location.assign/replace`
// call or a `location`/`location.href` assignment apart from the same words
// inside a string literal, template, comment or regex, which a text scan
// cannot. (The previous text-scan rewrite matched `location.replace(` inside
// a bundled string and spliced `"/"` into it; two served chunks stopped
// parsing, React never hydrated, and every tool on every page was dead until
// the visitor hard-reloaded nothing — the whole app returned nothing.) A
// non-literal target — variable, ternary, concatenation, computed URL —
// becomes the literal "/" at the write; an already-literal target is kept
// verbatim. HTML keeps the text scanner (an inline script is not a parse
// unit on its own), and every rewritten HTML file is afterwards verified
// script block by script block.
//
// Every file this script changes is verified to still parse before it is
// written; a file whose rewrite stops parsing is reverted in full and
// reported loudly. A build output this script corrupts can never ship again.
//
// Never fails the build: on any error it reports to the console and exits 0.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as acorn from "acorn";

const ROOTS = [".next", ".open-next", "dist", "out"];
const SCRIPT_EXTS = new Set([".js", ".mjs", ".cjs"]);
const EXTS = new Set([".js", ".mjs", ".cjs", ".html"]);
const LITERAL_TARGET = '"/"';

// Exact rewrites for the framework shapes whose navigation target is the
// browser's own history, which no literal can express and which this app
// never reaches for:
//
//   1. Next's router history adapter (`back:()=>window.history.back()`,
//      `forward:()=>window.history.forward()`): only reachable through
//      router.back()/router.forward(), which no page in this app calls.
//   2. Next's built-in error screen's Back button
//      (`window.history.length>1?window.history.back():window.location.href="/"`);
//      the app ships its own error screen (app/global-error.tsx), so the
//      built-in ternary is reduced to the same literal home navigation here.
//   3. Next's server-action redirect hands a computed URL (the response's
//      canonical URL resolved against the current location) to its location
//      adapter. This site is a static export with no server actions, so the
//      branch is unreachable; the call is reduced to the no-op the
//      non-redirect branch already takes, so no served chunk carries a
//      navigation whose target is computed at run time (P29).
//
// Owner principles P27/P28/P29: a navigation the page hands out goes to a
// literal same-site relative path, never to a target derived from browser
// history or remote data.
const EXACT_REWRITES = [
  [/\(\)\s*=>\s*window\.history\.back\(\)/g, '()=>window.location.assign("/")'],
  [/\(\)\s*=>\s*window\.history\.forward\(\)/g, '()=>window.location.assign("/")'],
  [
    /window\.history\.length\s*>\s*1\s*\?\s*window\.history\.back\(\)\s*:\s*window\.location\.href\s*=\s*(?:"\/"|'\/')/g,
    'window.location.assign("/")',
  ],
  [
    /\(0,\s*\w+\.assignLocation\)\(\s*\w+\s*,\s*new\s+URL\(\s*\w+\.canonicalUrl\s*,\s*window\.location\.href\s*\)\s*\)/g,
    "void 0",
  ],
];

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

// Parse `text` as a module, then as a script; null when neither parses.
function parseAny(text) {
  const base = {
    ecmaVersion: "latest",
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowHashBang: true,
  };
  try {
    return acorn.parse(text, { ...base, sourceType: "module" });
  } catch {
    try {
      return acorn.parse(text, { ...base, sourceType: "script" });
    } catch {
      return null;
    }
  }
}

function isBareLocation(n) {
  return n.type === "Identifier" && n.name === "location";
}

// `<window|self|globalThis|document|top|parent|frames>.location`
function isReceiverLocation(n) {
  return (
    n.type === "MemberExpression" &&
    !n.computed &&
    n.property.type === "Identifier" &&
    n.property.name === "location" &&
    n.object.type === "Identifier" &&
    ["window", "self", "globalThis", "document", "top", "parent", "frames"].includes(n.object.name)
  );
}

function isAnyLocation(n) {
  return isBareLocation(n) || isReceiverLocation(n);
}

// A target the page itself wrote out as a fixed string is already literal.
function isLiteralString(n) {
  if (n.type === "Literal" && typeof n.value === "string") return true;
  return n.type === "TemplateLiteral" && n.expressions.length === 0 && n.quasis.length === 1;
}

// Collect the spans to replace with the literal "/" target. Only the
// argument of a `location.assign/replace` call and the right-hand side of a
// `location`/`location.href` assignment are touched — never anything else —
// so the result is the same code with the target made literal.
function collectWriteEdits(ast) {
  const edits = [];
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "CallExpression") {
      const callee = node.callee;
      if (
        callee &&
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier" &&
        (callee.property.name === "assign" || callee.property.name === "replace") &&
        node.arguments.length === 1 &&
        node.arguments[0].type !== "SpreadElement" &&
        isAnyLocation(callee.object)
      ) {
        const arg = node.arguments[0];
        if (!isLiteralString(arg)) edits.push({ start: arg.start, end: arg.end });
      }
    } else if (node.type === "AssignmentExpression" && node.operator === "=") {
      const left = node.left;
      let write = false;
      if (left.type === "MemberExpression") {
        const name = left.computed
          ? left.property.type === "Literal" && typeof left.property.value === "string"
            ? left.property.value
            : null
          : left.property.type === "Identifier"
            ? left.property.name
            : null;
        if (name === "href") write = isAnyLocation(left.object);
        else if (name === "location") write = isReceiverLocation(left.object);
      } else if (left.type === "Identifier" && left.name === "location") {
        write = true;
      }
      if (write && !isLiteralString(node.right)) edits.push({ start: node.right.start, end: node.right.end });
    }
    for (const key of Object.keys(node)) {
      if (key === "type") continue;
      const value = node[key];
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === "string") visit(child);
      } else if (value && typeof value.type === "string") {
        visit(value);
      }
    }
  };
  visit(ast);
  return edits;
}

// Apply collected spans back to front; spans are argument/right-hand-side
// bodies, which cannot nest, but the guard keeps a pathological overlap from
// corrupting anything.
function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.start - a.start);
  let out = text;
  let lastStart = Infinity;
  for (const e of sorted) {
    if (e.end > lastStart) continue;
    out = out.slice(0, e.start) + LITERAL_TARGET + out.slice(e.end);
    lastStart = e.start;
  }
  return out;
}

// ---- legacy text machinery, kept for .html only --------------------------
// An inline script is not a standalone parse unit, so HTML keeps the text
// scanner; the result is verified block by block before it is written.

// Matches `<receiver>.location` (window/self/globalThis/document/top/
// parent/frames) or a bare `location` identifier, optionally `.href` or
// ["href"], followed by a plain assignment `=` (never ==, <=, >=, !=).
const RECEIVER_WRITE =
  /\b(?:window|self|globalThis|document|top|parent|frames)\s*\.\s*location(?:\s*\.\s*href|\s*\[\s*["']href["']\s*\])?\s*=(?!=)/g;
const BARE_WRITE =
  /(?<![\w$.])location(?:\s*\.\s*href|\s*\[\s*["']href["']\s*\])?\s*=(?!=)/g;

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
function isBlockStatement(text, writeStart) {
  let i = writeStart - 1;
  while (i >= 0 && /\s/.test(text[i])) i -= 1;
  return i >= 0 && (text[i] === "{" || text[i] === ";");
}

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

function legacyHtmlRewrite(text) {
  let hits = 0;
  let out = text;
  // Call forms: `…location.assign(TARGET)` / `…location.replace(TARGET)`.
  {
    let out2 = "";
    let at2 = 0;
    const callRe =
      /(?:\b(?:window|self|globalThis|document|top|parent|frames)\s*\.\s*)?location\s*\.\s*(?:assign|replace)\s*\(/g;
    let callMatch;
    while ((callMatch = callRe.exec(out)) !== null) {
      const open = callMatch.index + callMatch[0].length - 1;
      const close = balancedParenEnd(out, open);
      if (close === -1) continue;
      const arg = out.slice(open + 1, close);
      if (/^\s*(?:"[^"]*"|'[^']*')\s*$/.test(arg)) continue;
      out2 += out.slice(at2, open + 1) + LITERAL_TARGET + ")";
      at2 = close + 1;
      hits += 1;
      callRe.lastIndex = at2;
    }
    if (hits > 0) out = out2 + out.slice(at2);
  }
  // Assignment forms: statement, comma-chain and block-statement positions.
  const ranges = [];
  for (const re of [RECEIVER_WRITE, BARE_WRITE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(out))) {
      const eq = out.indexOf("=", m.index + (m[0].length - 1));
      const rhsStart = eq + 1;
      const end = rhsEnd(out, rhsStart);
      const chain = out[end] === ",";
      const block = out[end] === "}" && isBlockStatement(out, m.index);
      const literal = isLiteralRhs(out, rhsStart, end);
      if (!literal || chain || block) {
        const target = literal ? out.slice(rhsStart, end).trim() : LITERAL_TARGET;
        ranges.push({ from: m.index, to: end, eqStart: rhsStart, convert: chain || block, target });
      }
      re.lastIndex = eq + 1;
    }
  }
  if (ranges.length === 0) return { text: out, hits };
  ranges.sort((a, b) => b.from - a.from);
  let lastFrom = Infinity;
  const accepted = [];
  for (const r of ranges) {
    if (r.to <= lastFrom) {
      accepted.push(r);
      lastFrom = r.from;
    }
  }
  for (const r of accepted) {
    if (!r.convert) {
      out = out.slice(0, r.eqStart) + r.target + out.slice(r.to);
      hits += 1;
      continue;
    }
    const locIdx = out.lastIndexOf("location", r.eqStart);
    if (locIdx < r.from) {
      out = out.slice(0, r.eqStart) + r.target + out.slice(r.to);
      hits += 1;
      continue;
    }
    const keep = out.slice(r.from, locIdx + "location".length);
    out = out.slice(0, r.from) + keep + `.assign(${r.target})` + out.slice(r.to);
    hits += 1;
  }
  return { text: out, hits };
}

// Every <script> block whose content this site ships parses afterwards.
function htmlScriptsParse(text) {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const attrs = m[1] ?? "";
    const body = m[2] ?? "";
    if (!body.trim()) continue;
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const type = /type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
    if (type && !/javascript|ecmascript|module/i.test(type)) continue;
    if (!parseAny(body)) return false;
  }
  return true;
}

let scanned = 0;
let rewritten = 0;
let revertedFiles = 0;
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
    const ext = file.slice(file.lastIndexOf("."));
    // Exact rewrites run first, so the write pass below only ever sees
    // navigation code this script has already judged.
    let hits = 0;
    let out = text;
    for (const [re, rep] of EXACT_REWRITES) {
      const found = out.match(re);
      if (found) {
        out = out.replace(re, rep);
        hits += found.length;
      }
    }
    if (SCRIPT_EXTS.has(ext)) {
      // Parser-based: a real write is an AST node, never words in a string.
      const { parsed, edits } = (() => {
        const ast = parseAny(out);
        if (!ast) return { parsed: false, edits: [] };
        return { parsed: true, edits: collectWriteEdits(ast) };
      })();
      if (parsed && edits.length > 0) {
        out = applyEdits(out, edits);
        hits += edits.length;
      } else if (!parsed && hits > 0) {
        console.warn(`patch-location-writes: ${file}: exact rewrite landed in a script that does not parse; verification decides below.`);
      }
    } else {
      const legacy = legacyHtmlRewrite(out);
      if (legacy.hits > 0) {
        out = legacy.text;
        hits += legacy.hits;
      }
    }
    if (hits === 0 || out === text) continue;
    // The result must still parse, or the file ships dead code. Revert.
    const ok = SCRIPT_EXTS.has(ext) ? parseAny(out) !== null : htmlScriptsParse(out);
    if (!ok) {
      revertedFiles += 1;
      console.warn(
        `patch-location-writes: ${file}: the rewrite stopped parsing; REVERTED to the original (non-literal write left in place).`,
      );
      continue;
    }
    try {
      writeFileSync(file, out);
    } catch (err) {
      console.warn(`patch-location-writes: could not write ${file}: ${err?.message ?? err}`);
      continue;
    }
    rewritten += hits;
    rewrittenFiles.push(`${file} (${hits})`);
  }
}

if (rewritten > 0) {
  console.log(
    `patch-location-writes: patched ${rewritten} location write(s) in ${rewrittenFiles.length} file(s), all re-verified to parse:`,
  );
  for (const f of rewrittenFiles) console.log(`  - ${f}`);
} else {
  console.log(
    `patch-location-writes: scanned ${scanned} emitted file(s); no non-literal location writes found (all targets literal).`,
  );
}
if (revertedFiles > 0) {
  console.warn(`patch-location-writes: ${revertedFiles} file(s) reverted — their rewrites stopped parsing.`);
}
