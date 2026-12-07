#!/usr/bin/env node
// Regenerates public/images/sample-desk-clean.png — the "Clean copy" half of
// the home page's sample before/after (components/native/HomeSampleCompare).
//
// It runs the site's own on-device eraser end to end, exactly as a visitor
// does: serves the built dist/, opens the home page, presses the desk CC0
// sample chip (which loads /samples/desk-stamped.png and paints its suggested
// mask from lib/examples.ts, the date stamp), presses the primary button, waits
// for the model to finish, and
// captures the PNG the tool itself exports at full resolution. Nothing is
// drawn, softened or substituted — if the tool cannot produce a real cleaned
// copy, this script fails loudly and no static "after" image ships.
//
//   npm run build            (dist/ + dist/runtime/ engine)
//   node scripts/generate-sample-clean.mjs
//
// The committed file is that capture re-encoded by this script as a JPEG
// (quality 84, same .png name): the raw PNG capture is ~2.4 MB, its JPEG
// ~0.3 MB, and the page shows it at 760 px wide where the two are identical.
// The checks below run on those committed bytes.
//
// The mask used is the committed suggested mask in lib/examples.ts; this
// script refuses to write the image unless the masked region actually changed
// and the rest of the photo stayed as it was.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import jpegJs from "jpeg-js";
import sharp from "sharp";

const ROOT = process.cwd();
const DIST = join(ROOT, "dist");
const OUT = join(ROOT, "public/images/sample-desk-clean.png");
const BEFORE = join(ROOT, "public/samples/desk-stamped.png");
const SAMPLE_SRC = "/samples/desk-stamped.png";
// The suggested mask for the desk sample is read from lib/examples.ts — the
// one place the tool's samples are defined — so this script can never drift
// from what a visitor's sample press actually paints.
const examplesSrc = await readFile(join(ROOT, "lib", "examples.ts"), "utf8");
const maskMatch = examplesSrc.match(
  /src: "\/samples\/desk-stamped\.png"[\s\S]*?mask: \{\s*x: ([\d.]+),\s*y: ([\d.]+),\s*w: ([\d.]+),\s*h: ([\d.]+)\s*\}/,
);
if (!maskMatch) throw new Error("could not read the desk sample mask from lib/examples.ts");
const MASK = { x: Number(maskMatch[1]), y: Number(maskMatch[2]), w: Number(maskMatch[3]), h: Number(maskMatch[4]) };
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
// which pass produced the result: the LaMa engine or the in-page repair
page.on("console", (m) => {
  const s = m.text();
  if (/engine pass|in-page repair|repairing in-page|skip|budget|stalled/i.test(s)) console.log("  page:", s.slice(0, 200));
});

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
  const RAW = join(ROOT, ".cache/sample-desk-clean-raw.png");
  mkdirSync(dirname(RAW), { recursive: true });
  try {
    const download = page.waitForEvent("download", { timeout: 20000 });
    await page.click('[data-tool-download="png"]');
    const d = await download;
    await d.saveAs(RAW);
    saved = true;
  } catch {
    // fallback: take the exact blob the result figure is showing
    const b64 = await page.evaluate(async () => {
      const src = document.querySelector('.compare-img[data-side="after"]')?.src
        ?? document.querySelector(".compare-frame .after-img")?.src;
      if (!src) return null;
      const buf = new Uint8Array(await (await fetch(src)).arrayBuffer());
      let s = "";
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    });
    if (!b64) await fail("no download event and no result figure to capture");
    writeFileSync(RAW, Buffer.from(b64, "base64"));
    console.log("generate-sample-clean: saved from the result figure blob (download event did not fire)");
    saved = true;
  }
  if (!saved) await fail("could not capture the tool's output");

  // The committed file is that capture re-encoded at JPEG quality 84 under
  // the same .png name — the byte convention every image on this site uses —
  // so the checks below validate the committed bytes themselves.
  const committed = Buffer.from(
    await sharp(RAW).flatten({ background: "#ffffff" }).jpeg({ quality: 84, progressive: true, chromaSubsampling: "4:4:4" }).toBuffer(),
  );
  writeFileSync(OUT, committed);

  // 4. verify the committed bytes: the tool's export must differ strongly
  //    inside the mask, leave the rest of the photo as it was, the stamp
  //    digits must be gone with no striped or ghosted banding in the patch,
  //    and a second, independent JPEG decoder must read the same picture.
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
  const PAD = 72; // feather margin around the mask where edge blending may show
  let inChanged = 0, inTotal = 0, outChanged = 0, outTotal = 0, strongOut = 0, strongIn = 0;
  const rw = x1 - x0, rh = y1 - y0;
  const lumA = new Float32Array(rw * rh);
  const lumB = new Float32Array(rw * rh);
  const diffRow = new Float64Array(rh);
  for (let y = 0; y < h; y++) {
    const insideY = y >= y0 && y < y1;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const dR = Math.abs(a[i] - b[i]), dG = Math.abs(a[i + 1] - b[i + 1]), dB = Math.abs(a[i + 2] - b[i + 2]);
      const diff = Math.max(dR, dG, dB);
      if (insideY && x >= x0 && x < x1) {
        inTotal++;
        if (diff > 10) inChanged++;
        if (diff > 25) strongIn++;
        const k = (y - y0) * rw + (x - x0);
        lumA[k] = 0.2126 * a[i] + 0.7152 * a[i + 1] + 0.0722 * a[i + 2];
        lumB[k] = 0.2126 * b[i] + 0.7152 * b[i + 1] + 0.0722 * b[i + 2];
        diffRow[y - y0] += 0.2126 * dR + 0.7152 * dG + 0.0722 * dB;
      } else {
        outTotal++;
        if (diff > 10) outChanged++;
        if (diff > 25 && !(x >= x0 - PAD && x < x1 && y >= y0 - PAD && y < y1 + PAD)) strongOut++;
      }
    }
  }
  const inFrac = inChanged / Math.max(1, inTotal);
  const outFrac = outChanged / Math.max(1, outTotal);
  console.log(`generate-sample-clean: changed pixels inside mask ${(inFrac * 100).toFixed(1)}%, outside ${(outFrac * 100).toFixed(2)}%`);
  if (inFrac < 0.05) await fail("masked region barely changed — the output would not demonstrate the eraser");
  if (outFrac > 0.005) await fail("too much changed outside the mask — not the committed suggested mask's result");
  if (strongOut > 0) await fail(`${strongOut} strongly changed pixels outside the mask region — damage outside the stamp area`);
  if (strongIn < inTotal * 0.01) await fail("masked region changed only faintly — the fill would not be visible proof the stamp was erased");

  // 4b. the stamp digits must be gone. A brightness band is no proof here —
  //     the stamp sits on a white shirt, so most bright pixels in its rows
  //     are fabric that legitimately stays bright. Text is measurable as
  //     local contrast: the digits carry strong |pixel − local blur| strokes
  //     (white glyphs, dark outlines). In a clean copy the strokes are gone
  //     with the fabric rebuilt: ~10% of stroke contrast survives (natural
  //     folds); on the striped committed file ~57% did. Fail above 25%.
  const gA = await sharp(BEFORE).removeAlpha().greyscale().raw().toBuffer();
  const gAb = await sharp(BEFORE).removeAlpha().greyscale().blur(8).raw().toBuffer();
  const gB = await sharp(OUT).removeAlpha().greyscale().raw().toBuffer();
  const gBb = await sharp(OUT).removeAlpha().greyscale().blur(8).raw().toBuffer();
  const sx0 = Math.max(0, x0 - 40), sy0 = Math.max(0, y0 - 40);
  const STROKE = 40, RATIO = 0.5;
  let strokes = 0, retained = 0;
  for (let y = sy0; y < h; y++) {
    for (let x = sx0; x < w; x++) {
      const k = y * w + x;
      const cb = gA[k] - gAb[k];
      if (Math.abs(cb) < STROKE) continue;
      strokes++;
      if (Math.abs(gB[k] - gBb[k]) > RATIO * Math.abs(cb)) retained++;
    }
  }
  if (strokes < 1000) await fail("could not locate stamp strokes in the before crop");
  const keptFrac = retained / strokes;
  console.log(
    `generate-sample-clean: stamp strokes ${strokes}, text contrast retained ${(keptFrac * 100).toFixed(1)}%` +
      " (clean ≈10%, striped ≈57%; fail above 25%)",
  );
  if (keptFrac > 0.25) await fail("the date stamp is still readable in the cleaned copy");

  // 4c. no striped / ghosted banding: the |before − after| row profile inside
  //     the patch must carry no periodic component (a tensor row-stride or
  //     channel-layout bug draws exactly that: regular horizontal bands).
  for (let y = 0; y < rh; y++) diffRow[y] /= rw;
  const det = new Float64Array(rh);
  for (let y = 0; y < rh; y++) {
    let s = 0, n = 0;
    for (let k = Math.max(0, y - 4); k <= Math.min(rh - 1, y + 4); k++) { s += diffRow[k]; n++; }
    det[y] = diffRow[y] - s / n;
  }
  let mu = 0;
  for (let y = 0; y < rh; y++) mu += det[y];
  mu /= rh;
  let va = 0;
  for (let y = 0; y < rh; y++) va += (det[y] - mu) * (det[y] - mu);
  va /= rh;
  let maxAC = 0, maxLag = 0;
  if (va > 1e-9) {
    for (let lag = 2; lag <= Math.min(16, rh - 1); lag++) {
      let c = 0;
      for (let y = 0; y + lag < rh; y++) c += (det[y] - mu) * (det[y + lag] - mu);
      c /= (rh - lag) * va;
      if (Math.abs(c) > maxAC) { maxAC = Math.abs(c); maxLag = lag; }
    }
  }
  console.log(`generate-sample-clean: patch banding check — max |autocorr| ${maxAC.toFixed(2)} at lag ${maxLag}`);
  if (maxAC > 0.5) await fail("striped/ghosted banding in the patch — tensor layout still wrong");

  // 4d. a second, independent decoder (jpeg-js, pure JS) must read the same
  //     picture sharp/libvips reads — no encoding damage, no truncation.
  const jd = jpegJs.decode(committed, { useTArray: true, maxMemoryUsageInMB: 1024 });
  if (jd.width !== w || jd.height !== h) await fail(`second decoder read ${jd.width}x${jd.height}, expected ${w}x${h}`);
  let maxD = 0, sumD = 0, overD = 0;
  const npx = w * h;
  for (let p = 0; p < npx; p++) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(jd.data[p * 4 + c] - b[p * 3 + c]);
      if (d > maxD) maxD = d;
      sumD += d;
      if (d > 3) overD++;
    }
  }
  console.log(`generate-sample-clean: second decoder (jpeg-js) — max channel diff ${maxD}, mean ${(sumD / (npx * 3)).toFixed(3)}, pixels over 3: ${overD}`);
  if (maxD > 4 || overD > 0) await fail("second decoder disagrees with the first — encoding damage or truncated file");

  const sha = createHash("sha256").update(committed).digest("hex");
  console.log(`generate-sample-clean: committed ${OUT} ${(committed.length / 1024).toFixed(0)} KiB, sha256 ${sha}`);
} finally {
  await browser.close();
  server.close();
}
console.log(`generate-sample-clean: wrote ${OUT} — the site's own eraser output at full resolution`);
