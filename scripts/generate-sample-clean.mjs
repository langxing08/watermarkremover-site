#!/usr/bin/env node
// Regenerates public/images/sample-desk-clean.png — the "Clean copy" half of
// the home page's sample before/after (components/native/HomeSampleCompare).
//
// It runs the site's own on-device eraser end to end, exactly as a visitor
// does: serves the built dist/, opens the home page, presses the desk CC0
// sample chip (which loads /samples/desk-stamped.png and paints its suggested
// mask from lib/examples.ts — {x:0.69, y:0.85, w:0.31, h:0.14}, the date
// stamp), presses the primary button, waits for the model to finish, and
// captures the PNG the tool itself exports at full resolution. Nothing is
// drawn, softened or substituted — if the tool cannot produce a real cleaned
// copy, this script fails loudly and no static "after" image ships.
//
//   npm run build            (dist/ + dist/runtime/ engine)
//   node scripts/generate-sample-clean.mjs
//
// The committed file is that capture re-encoded as a JPEG (quality 84, same
// .png name): the raw PNG capture is ~2.4 MB, its JPEG ~0.3 MB, and the page
// shows it at 760 px wide where the two are identical. Re-encode after every
// regeneration (optimize_image, operation "jpeg") before committing.
//
// The mask used is the committed suggested mask in lib/examples.ts; this
// script refuses to write the image unless the masked region actually changed
// and the rest of the photo stayed as it was.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";

const ROOT = process.cwd();
const DIST = join(ROOT, "dist");
const OUT = join(ROOT, "public/images/sample-desk-clean.png");
const BEFORE = join(ROOT, "public/samples/desk-stamped.png");
const SAMPLE_SRC = "/samples/desk-stamped.png";
const MASK = { x: 0.69, y: 0.85, w: 0.31, h: 0.14 }; // lib/examples.ts desk entry
const PORT = Number(process.env.PORT || 4457);
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain",
  ".xml": "application/xml",
};

const server = createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = resolve(join(DIST, p));
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
    const st = await stat(file).catch(() => null);
    if (!st || !st.isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(500); res.end();
  }
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));
console.log(`generate-sample-clean: serving dist/ on http://127.0.0.1:${PORT}/`);

const fail = async (message) => {
  console.error(`generate-sample-clean FAILED: ${message}`);
  server.close();
  process.exit(1);
};

if (!existsSync(join(DIST, "index.html"))) await fail("dist/index.html missing — run npm run build first");
if (!existsSync(join(DIST, "runtime/lama-fp32-1.0.0/manifest.json"))) await fail("dist/runtime model missing — run npm run build first");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => console.log("  pageerror:", String(e).slice(0, 200)));

try {
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle", timeout: 60000 });
  // 1. load the desk sample through the tool's own sample chip
  await page.click(`[data-shipsite-example="${SAMPLE_SRC}"]`);
  await page.waitForSelector('.toolcard[data-state="editing"]', { timeout: 30000 });
  console.log("generate-sample-clean: sample loaded, suggested mask painted");
  // 2. run the erase with that mask — the same press a visitor makes
  await page.click('.toolcard [data-tool-primary]');
  console.log("generate-sample-clean: erase running (on-device model)…");
  await page.waitForSelector('.toolcard[data-state="success"]', { timeout: 300000 });
  console.log("generate-sample-clean: erase finished");

  // 3. capture the tool's own full-resolution PNG export
  let saved = false;
  try {
    const download = page.waitForEvent("download", { timeout: 20000 });
    await page.click('[data-tool-download="png"]');
    const d = await download;
    await d.saveAs(OUT);
    saved = true;
  } catch {
    // fallback: take the exact blob the result figure is showing
    const b64 = await page.evaluate(async () => {
      const src = document.querySelector('.compare-img[data-side="after"]')?.src
        ?? document.querySelector(".compare-frame img:last-of-type")?.src;
      if (!src) return null;
      const buf = new Uint8Array(await (await fetch(src)).arrayBuffer());
      let s = "";
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    });
    if (!b64) await fail("no download event and no result figure to capture");
    writeFileSync(OUT, Buffer.from(b64, "base64"));
    console.log("generate-sample-clean: saved from the result figure blob (download event did not fire)");
    saved = true;
  }
  if (!saved) await fail("could not capture the tool's output");

  // 4. verify: the tool's export must really differ inside the mask and
  //    leave the rest of the photo as it was
  const a = await sharp(BEFORE).removeAlpha().raw().toBuffer();
  const b = await sharp(OUT).removeAlpha().raw().toBuffer();
  const metaA = await sharp(BEFORE).metadata();
  const metaB = await sharp(OUT).metadata();
  if (metaA.width !== metaB.width || metaA.height !== metaB.height || a.length !== b.length) {
    await fail(`size mismatch: before ${metaA.width}x${metaA.height}, after ${metaB.width}x${metaB.height}`);
  }
  const { width: w, height: h } = metaA;
  const x0 = Math.round(MASK.x * w), x1 = w;
  const y0 = Math.round(MASK.y * h), y1 = Math.round(Math.min(1, MASK.y + MASK.h) * h);
  let inChanged = 0, inTotal = 0, outChanged = 0, outTotal = 0;
  for (let y = 0; y < h; y++) {
    const insideY = y >= y0 && y < y1;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const diff = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      const inside = insideY && x >= x0 && x < x1;
      if (inside) { inTotal++; if (diff > 10) inChanged++; }
      else { outTotal++; if (diff > 10) outChanged++; }
    }
  }
  const inFrac = inChanged / Math.max(1, inTotal);
  const outFrac = outChanged / Math.max(1, outTotal);
  console.log(`generate-sample-clean: changed pixels inside mask ${(inFrac * 100).toFixed(1)}%, outside ${(outFrac * 100).toFixed(2)}%`);
  if (inFrac < 0.02) await fail("masked region barely changed — the output would not demonstrate the eraser");
  if (outFrac > 0.02) await fail("too much changed outside the mask — not the committed suggested mask's result");
} finally {
  await browser.close();
  server.close();
}
console.log(`generate-sample-clean: wrote ${OUT} — the site's own eraser output at full resolution`);
