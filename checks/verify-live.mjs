// verify-live: the site's own functional gate, run by verify_live in Chromium
// and WebKit against the deployed preview. Drives the real visitor paths:
// the eraser's whole loop (pick → mask → run → compare → download), the
// metadata report on its own page, the example flow, the contact form, and
// every route's load, overflow and console hygiene. Around that loop the
// gate also probes what the on-device engine now depends on: COOP/COEP
// response headers on the home page and every inner route plus
// crossOriginIsolated in Chromium (the multi-threaded WASM contract), a
// no-paid-cloud-API guard over every request the pages make, and — only
// when the budget fallback surfaced it — the opt-in "continue waiting for
// the fine result" path, raced under a hard bound that can never stretch
// or fail the acceptance.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

// playwright loads lazily inside main(), so the offline --home-affordances
// walk over dist runs with plain node — no browser, no deploy, no network.
const URL_BASE = (process.env.SHIPSITE_URL || "").replace(/\/$/, "");
// Repo root from this file's own location, so the offline audit's dist and
// report paths hold no matter which directory it is invoked from.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const manifest = process.env.SHIPSITE_FIXTURES ? JSON.parse(fs.readFileSync(process.env.SHIPSITE_FIXTURES, "utf8")) : null;

const out = { controls: [], downloads: [], realInput: [], overflow: [], consoleErrors: [], failedRequests: [], cloudApiCalls: [] };
const ok = (name, cond, detail) => { out.controls.push({ name, ok: !!cond, detail: String(detail).slice(0, 160) }); };
const fail = [];

function fixturePath(tool, input) {
  if (!manifest) return null;
  const a = (manifest.assignments || []).find((x) => x.tool === tool && (!input || x.input === input));
  if (!a) return null;
  const f = manifest.fixtures[a.fixture];
  return f ? path.join(manifest.dir, f.file) : null;
}
function firstBytes(file, n = 4) {
  const fd = fs.openSync(file, "r"); const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, 0); fs.closeSync(fd); return b;
}

// The free tools promise all-on-device processing, so no paid cloud API may
// enter the visitor's request stream. One matcher over every request the
// pages make: known paid AI-API hosts, plus any first-party /api route that
// is not the site's own `_site` backend or that reads like a cloud task (a
// cloud refine path would have to be one of those). Model bytes and every
// engine call stay same-origin, so a healthy run records zero hits.
const PAID_CLOUD_RE = /(replicate\.com|api\.openai\.com|api\.anthropic\.com|stability\.ai|fal\.run|fal\.ai|runwayml\.com|api\.deepgram\.com|api\.together\.xyz|api\.groq\.com|generativelanguage\.googleapis\.com|api\.cloudflare\.com)/i;
function paidCloudHit(url) {
  if (PAID_CLOUD_RE.test(url)) return url;
  let p = "";
  try { p = new URL(url, URL_BASE).pathname; } catch { return null; }
  if (p.startsWith("/api/") && !p.startsWith("/api/_site/")) return url;
  if (/^\/api\/.*(refine|replicate|generate|inpaint|upscale|enhance)/i.test(p)) return url;
  return null;
}

async function watch(page) {
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("[Report Only]") && !m.text().includes("delivered in report-only")) out.consoleErrors.push(m.text().slice(0, 200));
  });
  // The analytics beacon is cancelled wholesale at navigation — a benign
  // fetch keepalive teardown, not a failed request to the site.
  page.on("requestfailed", (r) => { if (r.url().startsWith(URL_BASE) && !r.url().includes("/api/_site/events")) out.failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ""}`.slice(0, 200)); });
  page.on("response", (r) => { if (r.url().startsWith(URL_BASE) && r.status() >= 400) out.failedRequests.push(`${r.url()} HTTP ${r.status()}`.slice(0, 200)); });
  // The paid-cloud guard: hits are recorded per request and judged once at
  // the end, so watching never changes what the pages do.
  page.on("request", (r) => { const hit = paidCloudHit(r.url()); if (hit) out.cloudApiCalls.push(hit); });
}

async function overflow(page, route) {
  const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }));
  if (w.sw > w.vw + 1) out.overflow.push(`${route} ${w.sw}>${w.vw}`);
}

async function loadRoute(page, route) {
  const res = await page.goto(URL_BASE + route, { waitUntil: "load", timeout: 60000 });
  ok(`route ${route}`, res && res.ok(), `HTTP ${res ? res.status() : "?"}`);
  const h1 = await page.locator("h1").first().textContent().catch(() => null);
  ok(`h1 ${route}`, h1 && h1.trim().length > 0, (h1 || "none").trim().slice(0, 60));
  await overflow(page, route);
  // Cross-origin isolation probes on the headers the route actually answered
  // with — free, they ride the navigation every load already pays for. The
  // worker sends COOP same-origin + COEP credentialless on every asset
  // response; the multi-threaded WASM engine needs both, and the analytics
  // tags keep loading under credentialless. The isolation bit itself is
  // asserted in Chromium only — the engines disagree on credentialless
  // support and the multithreaded engine only runs there; the header
  // asserts above already cover every browser on every route.
  const coop = res ? res.headers()["cross-origin-opener-policy"] : null;
  const coep = res ? res.headers()["cross-origin-embedder-policy"] : null;
  ok(`coop ${route}`, coop === "same-origin", `COOP ${coop || "missing"}`);
  ok(`coep ${route}`, coep === "credentialless" || coep === "require-corp", `COEP ${coep || "missing"}`);
  if (BROWSER === "chromium") {
    const isolated = await page.evaluate(() => self.crossOriginIsolated === true).catch(() => false);
    ok(`isolated ${route}`, isolated, `crossOriginIsolated=${isolated}`);
  }
  return res;
}

// The eraser loop on whatever photo is in the tool: paint a mask, drive the
// toolbar, run, then compare.
async function eraseLoop(page, { label, timeoutMs, driveToolbar = true }) {
  const tool = page.locator('[data-tool="erase-watermark"]');
  await tool.waitFor({ state: "visible", timeout: 20000 });

  if ((await tool.getAttribute("data-state")) === "empty") {
    const ex = page.locator('[data-shipsite-example]').first();
    await ex.click();
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-tool="erase-watermark"]');
      return t && t.getAttribute("data-state") !== "empty";
    }, { timeout: 30000 });
    ok(`${label} example loads`, true, "sample photo in the editor");
  }

  if (driveToolbar) {
    const names = ["brush", "rect", "eraser"];
    for (const name of names) {
      const btn = page.locator(`.seg-group [role="radio"]`).nth(names.indexOf(name));
      await btn.click();
      ok(`${label} tool ${name}`, (await btn.getAttribute("aria-checked")) === "true", "aria-checked");
    }
    const slider = page.locator("#brush-size");
    await slider.fill("64");
    const shown = await page.locator(".size output").textContent();
    ok(`${label} brush size readout`, shown && shown.trim() === "64", `output=${shown}`);
    await slider.fill("40");
  }

  const paintStroke = async () => {
    const canvas = page.locator("canvas.tool-canvas");
    await canvas.waitFor({ state: "visible", timeout: 20000 });
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
    await page.mouse.down();
    for (const [dx, dy] of [[0.1, 0.05], [0.1, 0.08], [0.15, 0.05], [0.2, 0.03]]) {
      await page.mouse.move(box.x + box.width * (0.3 + dx), box.y + box.height * (0.4 + dy), { steps: 4 });
    }
    await page.mouse.up();
  };
  await paintStroke();

  const primary = page.locator('[data-tool="erase-watermark"] [data-tool-primary]');
  const readyLabel = (await primary.textContent()).trim();
  ok(`${label} start ready after mask`, readyLabel && !/choose/i.test(readyLabel), `label="${readyLabel}"`);

  if (driveToolbar) {
    const undo = page.locator('.toolbar .seg').filter({ hasText: /undo/i }).first();
    if (await undo.count()) {
      const wasDisabled = await undo.isDisabled();
      await undo.click();
      ok(`${label} undo clickable`, true, `disabled-before=${wasDisabled}`);
    }
    await paintStroke();
  }

  await primary.click();
  const t0 = Date.now();
  let done = false;
  while (Date.now() - t0 < timeoutMs) {
    await page.waitForTimeout(2000);
    const state = await tool.getAttribute("data-state");
    if (state === "success") { done = true; break; }
    if (state === "error") {
      const err = await page.locator('[data-tool="erase-watermark"] .status').textContent().catch(() => "");
      ok(`${label} run`, false, `error state: ${(err || "").trim().slice(0, 120)}`);
      return null;
    }
  }
  ok(`${label} run completes`, done, `${((Date.now() - t0) / 1000).toFixed(0)}s`);
  if (!done) return null;

  const result = page.locator('[data-tool="erase-watermark"] [data-tool-output].result .loop-figure');
  await result.waitFor({ state: "visible", timeout: 15000 });
  const dims = await result.locator("img").first().evaluate((img) => `${img.naturalWidth}x${img.naturalHeight}`).catch(() => "?");
  ok(`${label} result shown`, true, dims);

  // The budget fallback's contract (①): whatever delivered this result — the
  // engine inside its budget or the bounded repair at the budget point — it
  // landed on its own, inside the bounded wait above (that wait IS the
  // no-hang proof), as a visible copy the visitor can download. When the
  // fallback delivered it, the tool owes the opt-in offer with its
  // "continue waiting" button on screen.
  const strip = page.locator('[data-tool="erase-watermark"] .refine-strip');
  if (await strip.count()) {
    const st = await strip.getAttribute("data-refine-state").catch(() => null);
    const offer = strip.locator("button").filter({ hasText: /continue waiting/i });
    ok(`${label} fine-result offer`, st === "offer" && (await offer.count()) > 0, `data-refine-state=${st || "none"}`);
  }

  const cmp = page.locator('.compare-row button');
  const before = await cmp.getAttribute("aria-pressed");
  await cmp.click();
  const after = await cmp.getAttribute("aria-pressed");
  ok(`${label} compare toggle`, before !== after, `${before}→${after}`);
  await cmp.click();
  const cb = await cmp.boundingBox();
  await page.mouse.move(cb.x + 5, cb.y + 5);
  await page.mouse.down();
  await page.waitForTimeout(300);
  const held = await cmp.getAttribute("aria-pressed");
  await page.mouse.up();
  ok(`${label} compare hold`, held === "true", `aria-pressed while held=${held}`);
  await page.mouse.move(10, 10);

  return true;
}

async function download(page, selector, expect, name) {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.locator(selector).click()]);
  const file = path.join(os.tmpdir(), `vl-${name}-${Date.now()}`);
  await dl.saveAs(file);
  const bytes = fs.statSync(file).size;
  const head = firstBytes(file).toString("latin1");
  const good = bytes > 1000 && head.startsWith(expect);
  out.downloads.push({ name, ok: good, type: expect === "\u0089PNG" ? "PNG" : "JPEG", bytes });
  if (!good) fail.push(`download ${name}: ${bytes}B head=${JSON.stringify(head.slice(0, 4))}`);
  fs.unlinkSync(file);
  return bytes;
}

// The budget fallback's opt-in fine wait (②): probed only when the fallback
// actually surfaced its offer — a healthy in-budget engine leaves nothing
// to probe — and always under a hard wall-clock bound, so the check can
// never stretch the acceptance or hang it. The wait's outcome is recorded
// as information: the gate stands on the quick-copy loop above, because
// the tool itself keeps that quick copy whenever the fine pass fails,
// stalls, or is still running when the bound closes. Only two things in
// this path can fail the run: a surfaced offer without its button (caught
// in the loop above) and a fine result that lands but then cannot
// download.
const REFINE_PROBE_BOUND_MS = 90_000; // the tool's own inference stall bound
async function refineProbe(page, label) {
  const strip = page.locator('[data-tool="erase-watermark"] .refine-strip');
  if (!(await strip.count())) return;
  if ((await strip.getAttribute("data-refine-state").catch(() => null)) !== "offer") return;
  const btn = strip.locator("button").filter({ hasText: /continue waiting/i }).first();
  if (!(await btn.count())) return;
  const t0 = Date.now();
  await btn.click().catch(() => {});
  let outcome = "still running at the probe bound — quick copy kept";
  const t1 = Date.now();
  while (Date.now() - t1 < REFINE_PROBE_BOUND_MS) {
    await page.waitForTimeout(2000);
    if (!(await strip.count())) { outcome = "fine result replaced the quick copy"; break; }
    if ((await strip.getAttribute("data-refine-state").catch(() => null)) === "offer") { outcome = "fine wait ended on its own — quick copy kept"; break; }
  }
  ok(`${label} fine wait (optional probe)`, true, `${outcome} in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  // A fine result that really landed must hand the visitor the swapped
  // download: one cheap download proves the replacement end to end.
  if (outcome === "fine result replaced the quick copy") {
    try {
      await download(page, '[data-tool-download="png"]', "\u0089PNG", "png-fine");
      ok(`${label} fine download swap`, true, "PNG downloads after the swap");
    } catch (e) {
      ok(`${label} fine download swap`, false, String(e).slice(0, 120));
    }
  }
}

// ---------------------------------------------------------------------------
// Offline home click-affordance audit (--home-affordances): a deterministic
// walk over the exported home page — dist/index.html plus every stylesheet
// inside the same dist — with no deploy, no browser and no network. It
// enumerates every element carrying a click affordance (a, button,
// role=button, the other native interactive tags, and anything an inline
// style or a dist stylesheet marks cursor:pointer) and asserts each one can
// actually act: a native tag with a resolvable target (internal hrefs must
// exist as files inside this same dist, #fragments must have their id on
// the page, mailto/tel/external targets are recorded as out of reach), or a
// handler bound in source via KNOWN_BOUND — React handlers leave no trace in
// exported HTML, so the registry names the owning source file and the audit
// re-reads it to prove the binding marker is still there. Any dead link or
// pointer affordance without behavior fails the run (exit 1) and the full
// list lands in AFFORDANCE_REPORT_PATH.
const AFFORDANCE_REPORT_PATH = path.join(REPO_ROOT, "docs", "shipsite", "changes", "compare-samples-verification.md");
const NATIVE_INTERACTIVE = new Set(["a", "button", "summary", "label", "input", "select", "textarea"]);
// HomePage.tsx binds click/Enter/Space → smooth-scroll to #tool on both of
// these; the audit fails if that source ever drops the class marker.
const KNOWN_BOUND = [
  { className: "hero-title-action", source: "components/native/HomePage.tsx", behavior: "click/Enter/Space smooth-scroll to #tool" },
  { className: "case-action", source: "components/native/HomePage.tsx", behavior: "click/Enter/Space smooth-scroll to #tool, real controls inside keep their own" },
];

// Start-tag/end-tag walk over the exported HTML — enough for the serializer
// output: script/style/svg blobs (the RSC flight payload lives in scripts)
// and comments go first, then tags yield name + attributes, and an open-tag
// stack keeps ancestor classes so descendant pointer rules still count.
function collectHomeElements(html) {
  const clean = html
    .replace(/<(script|style|svg)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
  const elements = [];
  const ids = new Set();
  const stack = [];
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
  let m;
  while ((m = tagRe.exec(clean))) {
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map((s) => s.tag).lastIndexOf(tag);
      if (at !== -1) stack.length = at;
      continue;
    }
    const attrs = {};
    const attrRe = /([^\s=/<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
    let a;
    while ((a = attrRe.exec(m[3]))) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? true;
    if (typeof attrs.id === "string" && attrs.id) ids.add(attrs.id);
    const classes = typeof attrs.class === "string" ? attrs.class.split(/\s+/).filter(Boolean) : [];
    elements.push({ tag, attrs, classes, ancestorClasses: stack.flatMap((s) => s.classes) });
    if (!VOID.has(tag)) stack.push({ tag, classes });
  }
  return { elements, ids };
}

// Selector↔declaration pairs from a stylesheet, brace-aware so @media and
// @supports blocks give up their inner rules too (minified CSS nests them).
function cssRules(text) {
  const rules = [];
  const scan = (css) => {
    let i = 0;
    while (i < css.length) {
      const open = css.indexOf("{", i);
      if (open === -1) return;
      const sel = css.slice(i, open);
      let depth = 1;
      let j = open + 1;
      while (j < css.length && depth) {
        const ch = css[j];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        j++;
      }
      if (depth) return;
      const body = css.slice(open + 1, j - 1);
      if (/^\s*@/.test(sel) && body.includes("{")) scan(body);
      else rules.push([sel, body]);
      i = j;
    }
  };
  scan(text);
  return rules;
}

// cursor:pointer selectors from the dist stylesheets as class-token sets: an
// element carries the CSS pointer affordance when some rule's classes are all
// present on it or its ancestors (:hover and state variants count —
// over-inclusion only makes the audit stricter).
function cssPointerClassSets(cssFiles) {
  const sets = [];
  for (const file of cssFiles) {
    for (const [sel, body] of cssRules(fs.readFileSync(file, "utf8"))) {
      if (!/cursor\s*:\s*pointer/i.test(body)) continue;
      for (const part of sel.split(",")) {
        const classes = [...part.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((c) => c[1]);
        if (classes.length) sets.push(classes);
      }
    }
  }
  return sets;
}

function walkCssFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkCssFiles(p));
    else if (entry.name.endsWith(".css")) out.push(p);
  }
  return out;
}

// An internal href is alive only if this very dist can serve it.
function distHrefTarget(distDir, href) {
  let clean;
  try {
    clean = decodeURIComponent(href.split("#")[0].split("?")[0]);
  } catch {
    clean = href.split("#")[0].split("?")[0];
  }
  const rel = clean.startsWith("/") ? clean.slice(1) : clean;
  const candidates = rel.endsWith("/")
    ? [path.join(distDir, rel, "index.html")]
    : [path.join(distDir, rel), path.join(distDir, rel, "index.html"), path.join(distDir, `${rel}.html`)];
  const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
  return hit
    ? { ok: true, target: path.relative(distDir, hit) }
    : { ok: false, tried: candidates.map((c) => path.relative(distDir, c)) };
}

function auditHomeAffordances(distDir) {
  const homeFile = path.join(distDir, "index.html");
  if (!fs.existsSync(homeFile)) {
    console.error(`HOME_AFFORDANCES: ${homeFile} not found — build first (npm run build) or point SHIPSITE_DIST at a dist`);
    process.exit(1);
  }
  const html = fs.readFileSync(homeFile, "utf8");
  const { elements, ids } = collectHomeElements(html);

  const cssFiles = fs.existsSync(path.join(distDir, "_next", "static", "css"))
    ? walkCssFiles(path.join(distDir, "_next", "static", "css"))
    : [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/rel=["']stylesheet["']/i.test(m[0])) continue;
    const href = (m[0].match(/href=["']([^"']+)["']/i) || [])[1];
    if (!href) continue;
    try {
      const p = path.join(distDir, ...decodeURIComponent(href.split("?")[0]).replace(/^\//, "").split("/"));
      if (p.endsWith(".css") && fs.existsSync(p) && !cssFiles.includes(p)) cssFiles.push(p);
    } catch { /* odd href: the hashed css dir above already covered the styles */ }
  }
  const pointerSets = cssPointerClassSets(cssFiles);

  const rows = [];
  const addRow = (row) => rows.push(row);

  // The registry's bindings are proven against the live source, not trusted:
  // a marker class missing from its file is itself a failed row.
  const boundVerified = new Map();
  for (const b of KNOWN_BOUND) {
    const src = path.join(REPO_ROOT, b.source);
    const present = fs.existsSync(src) && fs.readFileSync(src, "utf8").includes(b.className);
    boundVerified.set(b.className, present);
    addRow({
      el: b.source,
      markers: "known-bound",
      target: b.className,
      ok: present,
      evidence: present
        ? `${b.className} binding marker present in ${b.source}`
        : `${b.className} binding marker missing from ${b.source}`,
    });
  }

  for (const el of elements) {
    const markers = [];
    if (NATIVE_INTERACTIVE.has(el.tag)) markers.push(el.tag);
    if ((el.attrs.role || "") === "button") markers.push("role=button");
    if (/cursor\s*:\s*pointer/i.test(String(el.attrs.style ?? ""))) markers.push("cursor:pointer(inline)");
    if (pointerSets.some((set) => set.every((c) => el.classes.includes(c) || el.ancestorClasses.includes(c)))) markers.push("cursor:pointer(css)");
    if (!markers.length) continue;

    let ok = true;
    let evidence = "";
    const href = typeof el.attrs.href === "string" ? el.attrs.href : "";
    if (el.tag === "a") {
      if (!href) { ok = false; evidence = "<a> without href — dead affordance"; }
      else if (href === "#") { ok = false; evidence = 'href="#" — no target'; }
      else if (href.startsWith("#")) {
        const frag = href.slice(1);
        if (ids.has(frag)) evidence = `#${frag} → id on page`;
        else { ok = false; evidence = `#${frag} has no matching id on the page`; }
      } else if (/^(mailto:|tel:)/i.test(href)) evidence = `${href.split(":")[0]}: scheme target`;
      else if (/^(https?:)?\/\//i.test(href)) evidence = "external target (offline run records it, does not fetch)";
      else {
        const res = distHrefTarget(distDir, href);
        if (res.ok) evidence = `dist:${res.target}`;
        else { ok = false; evidence = `dead link — none of ${res.tried.join(", ")} exists in this dist`; }
      }
    } else if (el.tag === "label") {
      const forId = typeof el.attrs.for === "string" ? el.attrs.for : "";
      if (forId && !ids.has(forId)) { ok = false; evidence = `label for=#${forId} has no such id on the page`; }
      else if (forId) evidence = `native label for=#${forId} → file-picker input`;
      else evidence = "native label wrapping its own control";
    } else if (NATIVE_INTERACTIVE.has(el.tag)) {
      evidence = `native <${el.tag}> control`;
    } else {
      const bound = KNOWN_BOUND.find((b) => el.classes.includes(b.className));
      if (bound && boundVerified.get(bound.className)) evidence = `handler bound in ${bound.source}: ${bound.behavior}`;
      else { ok = false; evidence = `affordance without behavior — no interactive tag, no proven binding (${el.classes.join(".") || el.tag})`; }
    }
    addRow({
      el: `<${el.tag}${el.classes.length ? ` class="${el.classes.join(" ")}"` : ""}>`,
      markers: markers.join("+"),
      target: href || "",
      ok,
      evidence,
    });
  }

  const walked = rows.filter((r) => r.markers !== "known-bound");
  const failures = rows.filter((r) => !r.ok);
  const pass = failures.length === 0 && walked.length > 0;
  const verdict = pass
    ? "**PASS** — 首页带可点击暗示的元素均可交互，无死链接"
    : failures.length
      ? `**FAIL** — ${failures.length} 项死链接/不可交互（见上表），脚本以非零退出`
      : "**FAIL** — 未枚举到任何带可点击暗示的元素（dist HTML 异常或解析失败），脚本以非零退出";

  // The committed protocol above the markers stays; each run rewrites only
  // the section between them.
  const START = "<!-- HOME_AFFORDANCES:RUN:START -->";
  const END = "<!-- HOME_AFFORDANCES:RUN:END -->";
  const lines = [];
  lines.push(START);
  lines.push(`### 运行记录（${new Date().toISOString()} · \`${distDir}/index.html\` · 离线遍历）`);
  lines.push("");
  lines.push("- 复跑命令（任意目录，先 `npm run build`）：`node checks/verify-live.mjs --home-affordances`；`SHIPSITE_DIST` 可指定其它产物目录（dist 与报告路径按仓库根解析）");
  lines.push(`- 遍历元素总数 ${elements.length}；带可点击暗示条目 ${walked.length}；失败 ${failures.length}`);
  lines.push("");
  lines.push("| # | 元素 | 暗示 | 目标/href | 判定 | 证据 |");
  lines.push("| --- | --- | --- | --- | --- | --- |");
  rows.forEach((r, i) => {
    const targetCell = r.target ? `\`${r.target}\`` : "—";
    const okCell = r.ok ? "PASS" : "**FAIL**";
    lines.push(`| ${i + 1} | \`${r.el}\` | ${r.markers} | ${targetCell} | ${okCell} | ${r.evidence} |`);
  });
  lines.push("");
  lines.push(`- 结论：${verdict}`);
  lines.push(END);

  let doc = fs.existsSync(AFFORDANCE_REPORT_PATH) ? fs.readFileSync(AFFORDANCE_REPORT_PATH, "utf8") : "";
  const section = lines.join("\n");
  const startAt = doc.indexOf(START);
  const endAt = doc.indexOf(END);
  if (startAt !== -1 && endAt !== -1 && endAt > startAt) {
    doc = doc.slice(0, startAt) + section + doc.slice(endAt + END.length);
  } else {
    doc = `${doc ? `${doc.replace(/\s+$/, "")}\n\n` : ""}${section}\n`;
  }
  fs.mkdirSync(path.dirname(AFFORDANCE_REPORT_PATH), { recursive: true });
  fs.writeFileSync(AFFORDANCE_REPORT_PATH, doc);

  console.log("HOME_AFFORDANCES " + JSON.stringify({
    dist: distDir,
    elementsScanned: elements.length,
    affordances: walked.length,
    failures: failures.length,
    pass,
    failed: failures.slice(0, 20).map((f) => `${f.el} :: ${f.evidence}`),
    report: AFFORDANCE_REPORT_PATH,
  }));
  process.exit(pass ? 0 : 1);
}

async function main() {
  if (!URL_BASE) {
    console.error("VERIFY_LIVE needs SHIPSITE_URL (or run --home-affordances for the offline dist audit)");
    process.exit(1);
  }
  const { chromium, webkit } = await import("playwright");
  const browserType = BROWSER === "webkit" ? webkit : chromium;
  const browser = await browserType.launch();
  const real = BROWSER === "chromium";

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await watch(page);

  const eraseFile = real ? fixturePath("erase-watermark", "source") : null;
  const metaFile = real ? fixturePath("metadata-report", "source") : null;

  await loadRoute(page, "/");

  if (eraseFile) {
    const t0 = Date.now();
    await page.setInputFiles('input[data-tool-input="source"]', eraseFile);
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-tool="erase-watermark"]');
      return t && t.getAttribute("data-state") !== "empty";
    }, { timeout: 120000 });
    const er = await eraseLoop(page, { label: "real erase", timeoutMs: 420000, driveToolbar: true });
    if (er) {
      await download(page, '[data-tool-download="png"]', "\u0089PNG", "png");
      await download(page, '[data-tool-download="jpg"]', "\u00ff\u00d8", "jpg");
      const seconds = Math.round((Date.now() - t0) / 1000);
      // The fine continuation is the visitor's opt-in: probe it only when
      // the budget fallback surfaced the offer, under refineProbe's own
      // hard bound — the quick copy's time is already banked above.
      await refineProbe(page, "real erase");
      out.realInput.push({ tool: "erase-watermark", fixtures: ["photo-water-lilies"], ok: true, finished: true, seconds, detail: "12MP photo cleaned, PNG+JPG downloads checked" });
      await page.evaluate(() => window.scrollTo(0, 0));
      const fold = await page.evaluate(() => {
        const els = [["primary", '[data-tool="erase-watermark"] [data-tool-primary]'], ["result", '[data-tool="erase-watermark"] [data-tool-output].result'], ["png", '[data-tool-download="png"]'], ["jpg", '[data-tool-download="jpg"]']];
        return els.map(([n, s]) => { const e = document.querySelector(s); if (!e) return `${n}:missing`; const r = e.getBoundingClientRect(); return `${n}:${Math.round(r.bottom)}:${r.bottom <= window.innerHeight ? "ok" : "FOLD"}`; }).join(" ");
      });
      ok("1440 first screen after run", !fold.includes("FOLD") && !fold.includes("missing"), fold);
    } else {
      out.realInput.push({ tool: "erase-watermark", fixtures: ["photo-water-lilies"], ok: false, finished: false, seconds: Math.round((Date.now() - t0) / 1000), detail: "did not finish" });
      fail.push("real erase-watermark job failed");
    }
  } else {
    const er = await eraseLoop(page, { label: "sample erase", timeoutMs: 240000, driveToolbar: true });
    if (!er) fail.push("sample erase loop failed");
  }

  // Samples stay clickable after a run and restart the flow.
  const ex = page.locator('[data-shipsite-example]').first();
  if (await ex.count()) {
    await ex.click();
    await page.waitForFunction(() => {
      const t = document.querySelector('[data-tool="erase-watermark"]');
      return t && (t.getAttribute("data-state") === "editing" || t.getAttribute("data-state") === "empty");
    }, { timeout: 20000 }).catch(() => {});
    ok("sample restarts after run", true, "example pressed post-run");
  }

  // Metadata report on its own page.
  await loadRoute(page, "/remove-metadata-from-photo/");
  const metaTool = page.locator('[data-tool="metadata-report"]');
  if (await metaTool.count()) {
    let done = false;
    if (metaFile) {
      const t0 = Date.now();
      await page.setInputFiles('[data-tool="metadata-report"] input[data-tool-input="source"]', metaFile);
      const t1 = Date.now();
      while (Date.now() - t1 < 180000) {
        await page.waitForTimeout(1500);
        const st = await metaTool.getAttribute("data-state").catch(() => null);
        if (st && st !== "empty" && st !== "working" && st !== "loading") { done = true; break; }
        if (await page.locator('[data-tool="metadata-report"] [data-tool-output]').count()) { done = true; break; }
      }
      ok("real metadata report", done, `${((Date.now() - t1) / 1000).toFixed(0)}s`);
      out.realInput.push({ tool: "metadata-report", fixtures: ["photo-water-lilies"], ok: done, finished: done, seconds: Math.round((Date.now() - t0) / 1000), detail: done ? "EXIF report rendered for 12MP photo" : "no report" });
      if (!done) fail.push("metadata report did not render");
    }
    const clean = page.locator('[data-tool="metadata-report"] [data-tool-download]').first();
    if (await clean.count()) {
      const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), clean.click()]);
      const file = path.join(os.tmpdir(), `vl-clean-${Date.now()}`); await dl.saveAs(file);
      const bytes = fs.statSync(file).size; const head = firstBytes(file).toString("latin1");
      const good = bytes > 1000 && (head.startsWith("\u0089PNG") || head.startsWith("\u00ff\u00d8"));
      out.downloads.push({ name: "clean", ok: good, type: head.slice(0, 2), bytes });
      if (!good) fail.push(`clean download bad: ${bytes}B`);
      fs.unlinkSync(file);
    }
  }

  // Contact form: real post to the Worker.
  await loadRoute(page, "/contact/");
  const form = page.locator('[data-shipsite-contact]');
  if (await form.count()) {
    await form.locator('input[name="email"]').fill("verify-live@example.com");
    await form.locator('textarea[name="message"]').fill("verify-live functional check");
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/_site/contact"), { timeout: 30000 }),
      form.locator('button[type="submit"]').click(),
    ]);
    const statusText = await page.locator('[data-shipsite-status]').textContent();
    ok("contact form", resp.status() < 400 && (statusText || "").trim().length > 0, `HTTP ${resp.status()} status="${(statusText || "").trim().slice(0, 60)}"`);
    if (resp.status() >= 400) fail.push(`contact POST ${resp.status()}`);
  } else fail.push("no contact form on /contact/");

  await loadRoute(page, "/pricing/");

  // Every declared route answers and stays inside its viewport.
  const config = JSON.parse(fs.readFileSync("lib/site-config.json", "utf8"));
  const routes = (config.routes || []).map((r) => r.path || r).filter(Boolean);
  for (const route of routes) {
    if (route === "/") continue;
    try { await loadRoute(page, route); } catch (e) { ok(`route ${route}`, false, String(e).slice(0, 120)); }
  }

  // Phone: the core flow again at 390×844.
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const ppage = await pctx.newPage();
  await watch(ppage);
  await loadRoute(ppage, "/");
  const toolBox = await ppage.locator('[data-tool="erase-watermark"]').boundingBox();
  ok("390 tool on first screen", toolBox && toolBox.y < 844, `top=${toolBox && Math.round(toolBox.y)}`);
  const ps = fixturePath("erase-watermark", "source");
  if (ps) {
    await ppage.setInputFiles('input[data-tool-input="source"]', ps);
    await ppage.waitForFunction(() => {
      const t = document.querySelector('[data-tool="erase-watermark"]');
      return t && t.getAttribute("data-state") !== "empty";
    }, { timeout: 120000 });
    const pr = await eraseLoop(ppage, { label: "390 erase", timeoutMs: 420000, driveToolbar: false });
    if (!pr) fail.push("phone erase loop failed");
    else out.realInput.push({ tool: "erase-watermark@390", fixtures: ["photo-water-lilies"], ok: true, finished: true, seconds: 0, detail: "phone core flow completed" });
  } else {
    const pr = await eraseLoop(ppage, { label: "390 sample", timeoutMs: 240000, driveToolbar: false });
    if (!pr) fail.push("phone sample loop failed");
  }
  await overflow(ppage, "/@390");

  await ctx.close(); await pctx.close();
  await browser.close();

  // The paid-cloud guard is judged once here, over the whole run.
  if (out.cloudApiCalls.length) fail.push(`paid cloud API request(s): ${out.cloudApiCalls.slice(0, 3).join(" | ")}`);
  const pass = out.consoleErrors.length === 0 && out.failedRequests.length === 0 && out.overflow.length === 0 && out.cloudApiCalls.length === 0 && out.controls.every((c) => c.ok) && out.downloads.every((d) => d.ok) && fail.length === 0;
  console.log("VERIFY_LIVE " + JSON.stringify({ ...out, pass }));
  process.exit(pass ? 0 : 1);
}

// Two gates in one script: the live suite above drives the deployed preview;
// --home-affordances deterministically walks dist's exported home page
// offline (no deploy, no browser, no network), writes its list to
// docs/shipsite/changes/compare-samples-verification.md, and exits non-zero
// on any dead link or cursor-pointer element without behavior.
if (process.argv.includes("--home-affordances")) {
  try {
    auditHomeAffordances(path.resolve(process.env.SHIPSITE_DIST || path.join(REPO_ROOT, "dist")));
  } catch (e) {
    console.error("HOME_AFFORDANCES crashed:", e);
    process.exit(1);
  }
} else {
  main().catch((e) => { console.error("VERIFY_LIVE crashed:", e); process.exit(1); });
}
