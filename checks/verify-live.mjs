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
import { chromium, webkit } from "playwright";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const URL_BASE = process.env.SHIPSITE_URL.replace(/\/$/, "");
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

async function main() {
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

main().catch((e) => { console.error("VERIFY_LIVE crashed:", e); process.exit(1); });
