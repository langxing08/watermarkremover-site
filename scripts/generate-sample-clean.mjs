#!/usr/bin/env node
// Regenerates the two committed assets behind the home page's sample
// before/after (components/native/HomeSampleCompare):
//
//   public/samples/desk-stamped.png      the "Before" half — the CC0 desk
//                                        photo with a date-stamp-style
//                                        watermark drawn dead centre
//   public/images/sample-desk-clean.png  the "After" half — the real export
//                                        of this site's own on-device eraser
//                                        erasing that centre watermark
//
// It also synthesizes the two long-tail-page sample marks on top of the desk
// clean copy and cleans them through the same real end-to-end run:
//
//   public/images/derived/remove-emoji-clean.w960.webp    the emoji sample's
//                                                         clean copy
//   public/images/derived/remove-sticker-clean.w960.webp  the sticker
//                                                         sample's clean copy
//
// Both marks are drawn programmatically — pure SVG shapes, no fonts, no
// fetched assets — so every sample this script touches stays CC0-derived and
// licence-clean.
//
// It runs the eraser end to end, exactly as a visitor does: serves the built
// dist/, opens the home page, presses the desk CC0 sample chip (which loads
// /samples/desk-stamped.png and paints its suggested mask from
// lib/examples.ts — the centre watermark box), presses the primary button,
// waits for the model to finish, and captures the PNG the tool itself exports
// at full resolution. Nothing is drawn, softened or substituted in the
// "after" half — if the tool cannot produce a real cleaned copy, this script
// fails loudly and no static "after" image ships.
//
//   npm run build            (dist/ + dist/runtime/ engine)
//   node scripts/generate-sample-clean.mjs
//
// Both committed files are re-encoded as JPEG quality 95 (progressive, no
// chroma subsampling — visually lossless) under their .png names, raised from
// the old quality 84 so the exported clean copy keeps edges and texture
// sharp. The checks below run on those committed bytes.
//
// One-time migration: while the committed sample still carries the legacy
// corner date stamp (the genuine camera stamp of the original photograph),
// the script first rebuilds the sample itself: it takes the committed clean
// copy — the corner stamp already erased and verified by the previous flow —
// as the base photo, draws the centre watermark onto it with sharp (amber
// seven-segment "06 12 '24" glyphs as pure SVG rects, no font dependency),
// writes the new sample, and mirrors it into dist/ so the page below loads
// the new bytes. On every later run the committed sample already carries the
// centre stamp and this step is skipped.
//
// The mask used is the committed suggested mask in lib/examples.ts; this
// script refuses to run unless that mask matches the centre box it draws, and
// refuses to write the image unless the masked region actually changed and
// the rest of the photo stayed as it was.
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
const BEFORE_IN_DIST = join(DIST, "samples/desk-stamped.png");
const SAMPLE_SRC = "/samples/desk-stamped.png";
// The desk watermark: a date-stamp-style "06 12 '24" drawn dead centre of the
// frame — hugging no edge or corner, legible but small against the photo.
// This box is the single source of truth for where the stamp is drawn; the
// suggested mask in lib/examples.ts must carry the same box (asserted below),
// so the mask a visitor's sample press paints can never drift from what this
// script draws and verifies.
const WATERMARK = { x: 0.34, y: 0.4, w: 0.32, h: 0.2, text: "06 12 '24" };
// Where the watermark lived before the centre rework: the genuine camera date
// stamp in the bottom-right corner of the original photograph.
const LEGACY_BOX = { x: 0.68, y: 0.84, w: 0.32, h: 0.16 };
// High-quality export for both committed files: JPEG quality 95, progressive,
// no chroma subsampling.
const JPEG = { quality: 95, progressive: true, chromaSubsampling: "4:4:4" };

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
const near = (p, q) => Math.abs(p - q) < 0.005;
if (!near(MASK.x, WATERMARK.x) || !near(MASK.y, WATERMARK.y) || !near(MASK.w, WATERMARK.w) || !near(MASK.h, WATERMARK.h)) {
  await fail(
    `lib/examples.ts desk mask (${MASK.x}, ${MASK.y}, ${MASK.w}, ${MASK.h}) does not match the centre watermark box ` +
      `(${WATERMARK.x}, ${WATERMARK.y}, ${WATERMARK.w}, ${WATERMARK.h}) this script draws — move the mask onto the centre box`,
  );
}

// ---- the centre watermark: seven-segment date-stamp glyphs as SVG rects ----
// Every glyph is plain rectangles, so drawing needs no fonts anywhere. The
// geometry is a pure function of the image size, which keeps later runs'
// checks aligned with the stamp an earlier run drew.
const SEVEN_SEG = {
  0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc",
  5: "afgcd", 6: "afgcde", 7: "abc", 8: "abcdefg", 9: "abcdfg",
};
const DIGIT_W = 52, DIGIT_H = 92, STROKE = 13, DIGIT_GAP = 14, WORD_GAP = 30, QUOTE_W = 12, QUOTE_H = 26;

function stampGeometry(imgW, imgH) {
  const glyphs = [];
  let cursor = 0;
  for (const ch of WATERMARK.text) {
    if (ch === " ") { cursor += WORD_GAP; continue; }
    if (ch === "'") { glyphs.push({ kind: "quote", x: cursor }); cursor += QUOTE_W + 8; continue; }
    const segs = SEVEN_SEG[ch];
    if (!segs) throw new Error(`watermark text character not drawable as a seven-segment digit: "${ch}"`);
    glyphs.push({ kind: "digit", segs, x: cursor });
    cursor += DIGIT_W + DIGIT_GAP;
  }
  const stampW = cursor - DIGIT_GAP;
  const left = Math.round(imgW / 2 - stampW / 2);
  const top = Math.round(imgH / 2 - DIGIT_H / 2);
  const rects = [];
  for (const glyph of glyphs) {
    const gx = left + glyph.x;
    if (glyph.kind === "quote") { rects.push([gx, top, QUOTE_W, QUOTE_H]); continue; }
    const seg = {
      a: [gx + 4, top, DIGIT_W - 8, STROKE],
      b: [gx + DIGIT_W - STROKE, top + 4, STROKE, DIGIT_H / 2 - 8],
      c: [gx + DIGIT_W - STROKE, top + DIGIT_H / 2 + 4, STROKE, DIGIT_H / 2 - 8],
      d: [gx + 4, top + DIGIT_H - STROKE, DIGIT_W - 8, STROKE],
      e: [gx, top + DIGIT_H / 2 + 4, STROKE, DIGIT_H / 2 - 8],
      f: [gx, top + 4, STROKE, DIGIT_H / 2 - 8],
      g: [gx + 4, top + DIGIT_H / 2 - STROKE / 2, DIGIT_W - 8, STROKE],
    };
    for (const s of glyph.segs) rects.push(seg[s]);
  }
  const els = rects.map(([x, y, rw2, rh2]) => `<rect x="${x}" y="${y}" width="${rw2}" height="${rh2}" rx="2"/>`).join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}" viewBox="0 0 ${imgW} ${imgH}">` +
    `<g fill="#141414" opacity="0.5" transform="translate(3,4)">${els}</g>` +
    `<g fill="#ffb300">${els}</g>` +
    `</svg>`;
  return { svg, rects };
}

// ---- synthesized emoji and sticker overlays (long-tail-page samples) ----
// Both marks are drawn as pure SVG shapes — circles, rects and one star path
// — so synthesis needs no fonts and fetches nothing, and each geometry is a
// pure function of the image size. Each function reports the pixel rects
// covering its drawing, so the script can derive the mask box it brushes and
// later verifies.

function emojiGeometry(imgW, imgH) {
  const r = Math.round(imgW * 0.075);
  const cx = Math.round(imgW * 0.76);
  const cy = Math.round(imgH * 0.68);
  const eyeR = Math.max(3, Math.round(r * 0.13));
  const eyeDx = Math.round(r * 0.42);
  const eyeDy = Math.round(r * 0.22);
  const mouthY = cy + Math.round(r * 0.22);
  const mouthHalf = Math.round(r * 0.55);
  const mouth =
    `M ${cx - mouthHalf} ${mouthY} A ${mouthHalf} ${Math.round(r * 0.42)} 0 0 0 ${cx + mouthHalf} ${mouthY}`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}" viewBox="0 0 ${imgW} ${imgH}">` +
    `<circle cx="${cx + Math.round(r * 0.06)}" cy="${cy + Math.round(r * 0.08)}" r="${r}" fill="#141414" opacity="0.35"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffc83d" stroke="#b98900" stroke-width="${Math.max(2, Math.round(r * 0.07))}"/>` +
    `<circle cx="${cx - eyeDx}" cy="${cy - eyeDy}" r="${eyeR}" fill="#5a3b00"/>` +
    `<circle cx="${cx + eyeDx}" cy="${cy - eyeDy}" r="${eyeR}" fill="#5a3b00"/>` +
    `<path d="${mouth}" fill="none" stroke="#5a3b00" stroke-width="${Math.max(3, Math.round(r * 0.12))}" stroke-linecap="round"/>` +
    `</svg>`;
  return { svg, rects: [[cx - r, cy - r, 2 * r, 2 * r]] };
}

function stickerGeometry(imgW, imgH) {
  const bw = Math.round(imgW * 0.2);
  const bh = Math.round(bw * 1.25);
  const border = Math.max(4, Math.round(bw * 0.09));
  const cx = Math.round(imgW * 0.26);
  const cy = Math.round(imgH * 0.3);
  const rot = -7;
  const rad = (rot * Math.PI) / 180;
  const R = Math.round(bw * 0.3);
  const rIn = Math.round(R * 0.45);
  const star = [];
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? R : rIn;
    star.push(`${(rr * Math.cos(ang)).toFixed(1)} ${(rr * Math.sin(ang)).toFixed(1)}`);
  }
  const badge = (fill, extra) =>
    `<rect x="${-bw / 2 - extra}" y="${-bh / 2 - extra}" width="${bw + 2 * extra}" height="${bh + 2 * extra}" rx="${Math.round(bw * 0.18)}" fill="${fill}"/>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${imgW}" height="${imgH}" viewBox="0 0 ${imgW} ${imgH}">` +
    `<g transform="translate(6,8)"><g transform="translate(${cx},${cy}) rotate(${rot})">${badge("#141414", border)}</g></g>` +
    `<g transform="translate(${cx},${cy}) rotate(${rot})">` +
    badge("#ffffff", border) +
    `<rect x="${-bw / 2}" y="${-bh / 2}" width="${bw}" height="${bh}" rx="${Math.round(bw * 0.14)}" fill="#e4572e"/>` +
    `<path d="M ${star.join(" L ")} Z" fill="#ffffff" transform="translate(0,${Math.round(bh * 0.06)})"/>` +
    `</g>` +
    `</svg>`;
  const hw = bw / 2 + border, hh = bh / 2 + border;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [ex, ey] of [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh]]) {
    const x = cx + ex * Math.cos(rad) - ey * Math.sin(rad);
    const y = cy + ex * Math.sin(rad) + ey * Math.cos(rad);
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return { svg, rects: [[Math.floor(minX), Math.floor(minY), Math.ceil(maxX - minX), Math.ceil(maxY - minY)]] };
}

// Captures the tool's own full-resolution PNG export: clicks the PNG download
// and saves the file; if the download event does not fire, falls back to the
// exact blob the result figure is showing. Shared by the desk flow and the
// synthesized-overlay flows.
async function captureToolExport(page, rawPath) {
  mkdirSync(dirname(rawPath), { recursive: true });
  try {
    const download = page.waitForEvent("download", { timeout: 20000 });
    await page.click('[data-tool-download="png"]');
    const d = await download;
    await d.saveAs(rawPath);
  } catch {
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
    writeFileSync(rawPath, Buffer.from(b64, "base64"));
    console.log("generate-sample-clean: saved from the result figure blob (download event did not fire)");
  }
}

// One synthesized long-tail sample, end to end: draw the mark onto the desk
// CC0 clean copy, load it through the tool's real upload path, brush a mask
// over it like a visitor, run the on-device eraser, capture the export, and
// verify it before writing the 960px-wide WebP the long-tail pages embed.
async function generateOverlayClean(page, { name, geometry }) {
  if (!existsSync(OUT)) await fail(`the ${name} sample builds on the committed desk clean copy, but ${OUT} is missing`);
  const { width: w, height: h } = await sharp(OUT).metadata();
  if (w < 960) await fail(`the ${name} base is only ${w}px wide — a w960 export would have to upscale`);
  const geo = geometry(w, h);
  let bx0 = w, by0 = h, bx1 = 0, by1 = 0;
  for (const [rx, ry, rw2, rh2] of geo.rects) {
    bx0 = Math.min(bx0, rx); by0 = Math.min(by0, ry);
    bx1 = Math.max(bx1, rx + rw2); by1 = Math.max(by1, ry + rh2);
  }
  const box = { x: bx0 / w, y: by0 / h, w: (bx1 - bx0) / w, h: (by1 - by0) / h };

  // synthesize the "before" sample: the desk clean copy plus the drawn mark.
  // Only the cleaned WebPs are committed; the stamped intermediate stays in
  // .cache/.
  const beforePath = join(ROOT, `.cache/${name}-stamped.png`);
  mkdirSync(dirname(beforePath), { recursive: true });
  const basePx = await sharp(OUT).removeAlpha().raw().toBuffer();
  const beforeBuf = await sharp(basePx, { raw: { width: w, height: h, channels: 3 } })
    .composite([{ input: Buffer.from(geo.svg), left: 0, top: 0 }])
    .png()
    .toBuffer();
  writeFileSync(beforePath, beforeBuf);
  const strokes = await strokePixels(beforePath, box);
  if (strokes < 600) await fail(`the synthesized ${name} overlay barely shows in the sample — drawing failed`);
  console.log(`generate-sample-clean: ${name} overlay drawn — ${strokes} stroke pixels in its box`);

  // the tool's real upload path, then a brush mask over the mark — the same
  // load-and-paint a visitor makes
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle", timeout: 60000 });
  let fileInput = page.locator('.toolcard input[type="file"]').first();
  if (!(await fileInput.count())) fileInput = page.locator('input[type="file"]').first();
  if (!(await fileInput.count())) await fail("no file input in the tool to load the synthesized sample through");
  await fileInput.setInputFiles(beforePath);
  try {
    await page.waitForSelector('.toolcard[data-state="editing"]', { timeout: 30000 });
  } catch {
    await fail(`${name}: the tool did not enter its editing state after the upload — the upload path changed`);
  }
  await page.waitForSelector(".toolcard canvas", { timeout: 30000 });
  await page.waitForTimeout(300); // let the photo settle into the canvas before painting
  let cb = await page.locator(".toolcard canvas.tool-canvas").first().boundingBox().catch(() => null);
  if (!cb) cb = await page.locator(".toolcard canvas").first().boundingBox().catch(() => null);
  if (!cb) await fail(`could not locate the editing canvas to brush the ${name} mask`);
  const px = (fx) => cb.x + fx * cb.width;
  const py = (fy) => cb.y + fy * cb.height;
  const inset = Math.max(box.w, box.h) * 0.15;
  for (const fy of [0.2, 0.4, 0.6, 0.8]) {
    await page.mouse.move(px(box.x + inset), py(box.y + fy * box.h));
    await page.mouse.down();
    await page.mouse.move(px(box.x + box.w - inset), py(box.y + fy * box.h), { steps: 12 });
    await page.mouse.up();
  }
  for (const fx of [0.2, 0.4, 0.6, 0.8]) {
    await page.mouse.move(px(box.x + fx * box.w), py(box.y + inset));
    await page.mouse.down();
    await page.mouse.move(px(box.x + fx * box.w), py(box.y + box.h - inset), { steps: 12 });
    await page.mouse.up();
  }
  await page.click('.toolcard [data-tool-primary]');
  console.log(`generate-sample-clean: ${name} erase running (on-device model)…`);
  await page.waitForSelector('.toolcard[data-state="success"]', { timeout: 300000 });

  const rawPath = join(ROOT, `.cache/${name}-clean-raw.png`);
  await captureToolExport(page, rawPath);

  // verify the export on full-resolution bytes: the tool's output must differ
  // strongly inside the brushed mask, leave the rest of the photo as it was,
  // and the mark's strokes must be gone — the same local-contrast measure the
  // desk flow decides "the stamp is there / gone" with.
  const a = await sharp(beforePath).removeAlpha().raw().toBuffer();
  const b = await sharp(rawPath).removeAlpha().raw().toBuffer();
  const metaA = await sharp(beforePath).metadata();
  const metaB = await sharp(rawPath).metadata();
  if (metaA.width !== metaB.width || metaA.height !== metaB.height || a.length !== b.length) {
    await fail(`${name}: size mismatch — before ${metaA.width}x${metaA.height}, after ${metaB.width}x${metaB.height}`);
  }
  // brush strokes can spill past the mark's bounding box, so the change
  // statistics run on a slightly inflated box; anything strongly changed
  // beyond it (plus a 72px feather margin) is damage outside the mask.
  const INF = 0.04;
  const vBox = { x: Math.max(0, box.x - INF), y: Math.max(0, box.y - INF), w: 0, h: 0 };
  vBox.w = Math.min(1 - vBox.x, box.w + 2 * INF);
  vBox.h = Math.min(1 - vBox.y, box.h + 2 * INF);
  const x0 = Math.round(vBox.x * w), x1 = Math.round(Math.min(1, vBox.x + vBox.w) * w);
  const y0 = Math.round(vBox.y * h), y1 = Math.round(Math.min(1, vBox.y + vBox.h) * h);
  const PAD = 72;
  let inChanged = 0, inTotal = 0, outChanged = 0, outTotal = 0, strongOut = 0, strongIn = 0;
  for (let y = 0; y < h; y++) {
    const insideY = y >= y0 && y < y1;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const diff = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
      if (insideY && x >= x0 && x < x1) {
        inTotal++;
        if (diff > 10) inChanged++;
        if (diff > 25) strongIn++;
      } else {
        outTotal++;
        if (diff > 10) outChanged++;
        if (diff > 25 && !(x >= x0 - PAD && x < x1 + PAD && y >= y0 - PAD && y < y1 + PAD)) strongOut++;
      }
    }
  }
  const inFrac = inChanged / Math.max(1, inTotal);
  const outFrac = outChanged / Math.max(1, outTotal);
  console.log(`generate-sample-clean: ${name} — changed pixels inside mask ${(inFrac * 100).toFixed(1)}%, outside ${(outFrac * 100).toFixed(2)}%`);
  if (inFrac < 0.05) await fail(`${name}: masked region barely changed — the brush mask missed the mark`);
  if (outFrac > 0.005) await fail(`${name}: too much changed outside the mask — not a clean masked erase`);
  if (strongOut > 0) await fail(`${name}: ${strongOut} strongly changed pixels outside the mask region — damage outside the brushed area`);
  if (strongIn < inTotal * 0.01) await fail(`${name}: masked region changed only faintly — the fill is not visible proof the mark was erased`);
  const strokesAfter = await strokePixels(rawPath, box);
  console.log(`generate-sample-clean: ${name} — stroke pixels ${strokes} before, ${strokesAfter} after (fail above ${(0.4 * strokes).toFixed(0)})`);
  if (strokesAfter > 0.4 * strokes) await fail(`the ${name} mark is still readable in the cleaned copy`);

  const outFile = join(ROOT, "public/images/derived", `remove-${name}-clean.w960.webp`);
  mkdirSync(dirname(outFile), { recursive: true });
  await sharp(rawPath).resize({ width: 960 }).webp({ quality: 90 }).toFile(outFile);
  const outMeta = await sharp(outFile).metadata();
  if (outMeta.format !== "webp" || outMeta.width !== 960) {
    await fail(`${name}: derived file came out ${outMeta.format} ${outMeta.width}px wide, expected webp at 960px`);
  }
  const bytes = await readFile(outFile);
  console.log(`generate-sample-clean: committed ${outFile} ${(bytes.length / 1024).toFixed(0)} KiB, sha256 ${createHash("sha256").update(bytes).digest("hex")}`);
}

// Strong local-contrast pixels (|pixel − blur| ≥ 40 in greyscale) inside a
// normalised box — the same measure the watermark-gone check uses, so "the
// stamp is there" and "the stamp is gone" are decided by one definition.
async function strokePixels(file, box) {
  const meta = await sharp(file).metadata();
  const g = await sharp(file).removeAlpha().greyscale().raw().toBuffer();
  const gb = await sharp(file).removeAlpha().greyscale().blur(8).raw().toBuffer();
  const w = meta.width;
  const h = meta.height;
  const bx0 = Math.max(0, Math.round(box.x * w));
  const bx1 = Math.min(w, Math.round((box.x + box.w) * w));
  const by0 = Math.max(0, Math.round(box.y * h));
  const by1 = Math.min(h, Math.round((box.y + box.h) * h));
  let n = 0;
  for (let y = by0; y < by1; y++) {
    for (let x = bx0; x < bx1; x++) {
      const k = y * w + x;
      if (Math.abs(g[k] - gb[k]) >= 40) n++;
    }
  }
  return n;
}

// ---- rebuild the sample with the centre watermark (first run after the rework)
const beforeMeta = await sharp(BEFORE).metadata();
const centreStrokes = await strokePixels(BEFORE, WATERMARK);
const legacyStrokes = await strokePixels(BEFORE, LEGACY_BOX);
const sampleCentred = centreStrokes >= 1000 && legacyStrokes < 1200;
console.log(
  `generate-sample-clean: sample watermark check — centre stroke pixels ${centreStrokes}, legacy corner ${legacyStrokes}` +
    (sampleCentred ? " (centre stamp in place)" : " (legacy corner-stamp sample — rebuilding with the centre watermark)"),
);
let baseRaw = null; // raw RGB of the pristine pre-stamp photo, when this run rebuilds the sample
if (!sampleCentred) {
  if (!existsSync(OUT)) await fail("the sample needs rebuilding from the committed clean copy, but public/images/sample-desk-clean.png is missing");
  const cleanMeta = await sharp(OUT).metadata();
  if (cleanMeta.width !== beforeMeta.width || cleanMeta.height !== beforeMeta.height) {
    await fail(`cannot rebuild the sample: the committed clean copy is ${cleanMeta.width}x${cleanMeta.height}, the sample ${beforeMeta.width}x${beforeMeta.height}`);
  }
  const cleanCorner = await strokePixels(OUT, LEGACY_BOX);
  if (cleanCorner >= 1200) {
    await fail("the committed clean copy still shows the legacy corner stamp — regenerate it with the previous flow first, then rerun");
  }
  const baseBuf = await readFile(OUT);
  const stamp = stampGeometry(beforeMeta.width, beforeMeta.height);
  const sample = Buffer.from(
    await sharp(baseBuf)
      .composite([{ input: Buffer.from(stamp.svg), left: 0, top: 0 }])
      .flatten({ background: "#ffffff" })
      .jpeg(JPEG)
      .toBuffer(),
  );
  writeFileSync(BEFORE, sample);
  // Mirror into the built tree so the page below loads the new sample bytes
  // (the static server sends no-store, a reload is enough).
  if (existsSync(dirname(BEFORE_IN_DIST))) writeFileSync(BEFORE_IN_DIST, sample);
  baseRaw = await sharp(baseBuf).removeAlpha().raw().toBuffer();
  console.log(
    `generate-sample-clean: sample rebuilt with the centre watermark — ${(sample.length / 1024).toFixed(0)} KiB, sha256 ${createHash("sha256").update(sample).digest("hex")}`,
  );
}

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
  const RAW = join(ROOT, ".cache/sample-desk-clean-raw.png");
  await captureToolExport(page, RAW);

  // The committed files are those bytes re-encoded at JPEG quality 95
  // (progressive, 4:4:4) under the same .png names — the site's byte
  // convention, at a quality that keeps the erased centre sharp — so the
  // checks below validate the committed bytes themselves.
  const committed = Buffer.from(
    await sharp(RAW).flatten({ background: "#ffffff" }).jpeg(JPEG).toBuffer(),
  );
  writeFileSync(OUT, committed);

  // 4. verify the committed bytes: the tool's export must differ strongly
  //    inside the mask, leave the rest of the photo as it was, the centre
  //    watermark must be gone with the patch as sharp as the photo around it,
  //    no striped or ghosted banding in the patch, and a second, independent
  //    JPEG decoder must read the same picture.
  const a = await sharp(BEFORE).removeAlpha().raw().toBuffer();
  const b = await sharp(OUT).removeAlpha().raw().toBuffer();
  const metaA = await sharp(BEFORE).metadata();
  const metaB = await sharp(OUT).metadata();
  if (metaA.width !== metaB.width || metaA.height !== metaB.height || a.length !== b.length) {
    await fail(`size mismatch: before ${metaA.width}x${metaA.height}, after ${metaB.width}x${metaB.height}`);
  }
  const { width: w, height: h } = metaA;
  const x0 = Math.round(MASK.x * w), x1 = Math.round(Math.min(1, MASK.x + MASK.w) * w);
  const y0 = Math.round(MASK.y * h), y1 = Math.round(Math.min(1, MASK.y + MASK.h) * h);
  const PAD = 72; // feather margin around the mask where edge blending may show
  let inChanged = 0, inTotal = 0, outChanged = 0, outTotal = 0, strongOut = 0, strongIn = 0;
  const rw = x1 - x0, rh = y1 - y0;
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
        diffRow[y - y0] += 0.2126 * dR + 0.7152 * dG + 0.0722 * dB;
      } else {
        outTotal++;
        if (diff > 10) outChanged++;
        if (diff > 25 && !(x >= x0 - PAD && x < x1 + PAD && y >= y0 - PAD && y < y1 + PAD)) strongOut++;
      }
    }
  }
  const inFrac = inChanged / Math.max(1, inTotal);
  const outFrac = outChanged / Math.max(1, outTotal);
  console.log(`generate-sample-clean: changed pixels inside mask ${(inFrac * 100).toFixed(1)}%, outside ${(outFrac * 100).toFixed(2)}%`);
  if (inFrac < 0.05) await fail("masked region barely changed — the output would not demonstrate the eraser");
  if (outFrac > 0.005) await fail("too much changed outside the mask — not the committed suggested mask's result");
  if (strongOut > 0) await fail(`${strongOut} strongly changed pixels outside the mask region — damage outside the watermark area`);
  if (strongIn < inTotal * 0.01) await fail("masked region changed only faintly — the fill would not be visible proof the watermark was erased");

  // 4b. the centre watermark's glyphs must be gone. While this run rebuilt
  //     the sample from the pristine pre-stamp base, that base is the
  //     reference: the stamp is exactly sample − base on the glyph pixels,
  //     and the cleaned copy must not carry it. On steady-state runs there
  //     is no pristine base in hand, so the glyphs are measured as local
  //     contrast (|pixel − blur|) and most of that contrast must be gone.
  const glyph = stampGeometry(w, h);
  let gx0 = w, gy0 = h, gx1 = 0, gy1 = 0;
  for (const [rx, ry, rw2, rh2] of glyph.rects) {
    gx0 = Math.min(gx0, rx); gy0 = Math.min(gy0, ry);
    gx1 = Math.max(gx1, rx + rw2); gy1 = Math.max(gy1, ry + rh2);
  }
  const onGlyph = (x, y) =>
    glyph.rects.some(([rx, ry, rw2, rh2]) => x >= rx && x < rx + rw2 && y >= ry && y < ry + rh2);
  if (baseRaw) {
    let sigBefore = 0, sigAfter = 0, n = 0;
    for (let y = gy0; y < gy1; y++) {
      for (let x = gx0; x < gx1; x++) {
        if (!onGlyph(x, y)) continue;
        const i = (y * w + x) * 3;
        const db = Math.max(Math.abs(a[i] - baseRaw[i]), Math.abs(a[i + 1] - baseRaw[i + 1]), Math.abs(a[i + 2] - baseRaw[i + 2]));
        const da = Math.max(Math.abs(b[i] - baseRaw[i]), Math.abs(b[i + 1] - baseRaw[i + 1]), Math.abs(b[i + 2] - baseRaw[i + 2]));
        sigBefore += db; sigAfter += da; n++;
      }
    }
    const meanBefore = sigBefore / Math.max(1, n), meanAfter = sigAfter / Math.max(1, n);
    console.log(
      `generate-sample-clean: centre watermark signal ${meanBefore.toFixed(1)}, residual after erase ${meanAfter.toFixed(1)} ` +
        `over ${n} glyph pixels (fail above ${(0.35 * meanBefore).toFixed(1)})`,
    );
    if (meanBefore < 40) await fail("the centre watermark is barely visible in the rebuilt sample — the stamp overlay failed");
    if (meanAfter > 0.35 * meanBefore) await fail("the centre watermark is still readable in the cleaned copy");
  } else {
    const gA = await sharp(BEFORE).removeAlpha().greyscale().raw().toBuffer();
    const gAb = await sharp(BEFORE).removeAlpha().greyscale().blur(8).raw().toBuffer();
    const gB = await sharp(OUT).removeAlpha().greyscale().raw().toBuffer();
    const gBb = await sharp(OUT).removeAlpha().greyscale().blur(8).raw().toBuffer();
    let strokes = 0, retained = 0;
    for (let y = gy0; y < gy1; y++) {
      for (let x = gx0; x < gx1; x++) {
        if (!onGlyph(x, y)) continue;
        const k = y * w + x;
        const cb = gA[k] - gAb[k];
        if (Math.abs(cb) < 40) continue;
        strokes++;
        if (Math.abs(gB[k] - gBb[k]) > 0.4 * Math.abs(cb)) retained++;
      }
    }
    if (strokes < 800) await fail("could not locate the centre watermark's strokes in the sample");
    const keptFrac = retained / strokes;
    console.log(
      `generate-sample-clean: watermark glyph strokes ${strokes}, contrast retained ${(keptFrac * 100).toFixed(1)}% (fail above 40%)`,
    );
    if (keptFrac > 0.4) await fail("the centre watermark is still readable in the cleaned copy");
  }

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

  // 4c+. sharpness: the erased centre must not be softer than the photo it
  //      replaced. Compare mean gradient energy in the patch (inset past the
  //      feathered mask edge) with the untouched ring of photo around it —
  //      and, on a rebuilding run where the pre-stamp base is in hand, with
  //      the very region the watermark was drawn over.
  const lumOf = (rgb) => {
    const L = new Float32Array(w * h);
    for (let p = 0; p < w * h; p++) L[p] = 0.2126 * rgb[p * 3] + 0.7152 * rgb[p * 3 + 1] + 0.0722 * rgb[p * 3 + 2];
    return L;
  };
  const gradMean = (L, bx0, by0, bx1, by1) => {
    let s = 0, n = 0;
    for (let y = Math.max(1, by0); y < Math.min(h - 1, by1); y++) {
      for (let x = Math.max(1, bx0); x < Math.min(w - 1, bx1); x++) {
        const k = y * w + x;
        s += Math.abs(L[k + 1] - L[k - 1]) + Math.abs(L[k + w] - L[k - w]);
        n++;
      }
    }
    return s / Math.max(1, n);
  };
  const LB = lumOf(b);
  const patchE = gradMean(LB, x0 + 8, y0 + 8, x1 - 8, y1 - 8);
  const RING = 64;
  const ox0 = Math.max(1, x0 - RING), oy0 = Math.max(1, y0 - RING);
  const ox1 = Math.min(w - 1, x1 + RING), oy1 = Math.min(h - 1, y1 + RING);
  const px0 = Math.max(1, x0), py0 = Math.max(1, y0), px1 = Math.min(w - 1, x1), py1 = Math.min(h - 1, y1);
  let ringS = 0, ringN = 0;
  for (let y = oy0; y < oy1; y++) {
    const inPatchRows = y >= py0 && y < py1;
    for (let x = ox0; x < ox1; x++) {
      if (inPatchRows && x >= px0 && x < px1) continue;
      const k = y * w + x;
      ringS += Math.abs(LB[k + 1] - LB[k - 1]) + Math.abs(LB[k + w] - LB[k - w]);
      ringN++;
    }
  }
  const sharpRing = patchE / Math.max(1e-6, ringS / Math.max(1, ringN));
  console.log(`generate-sample-clean: patch sharpness ${(sharpRing * 100).toFixed(0)}% of the surrounding photo (fail below 40%)`);
  if (sharpRing < 0.4) await fail("the erased centre region is blurrier than the photo around it — sharpness check failed");
  if (baseRaw) {
    const baseE = gradMean(lumOf(baseRaw), x0 + 8, y0 + 8, x1 - 8, y1 - 8);
    const sharpBase = patchE / Math.max(1e-6, baseE);
    console.log(`generate-sample-clean: patch sharpness ${(sharpBase * 100).toFixed(0)}% of the pre-stamp region it replaced (fail below 40%)`);
    if (sharpBase < 0.4) await fail("the erased centre region is blurrier than the original photo it replaced — sharpness check failed");
  }

  // 4d. a second, independent decoder (jpeg-js, pure JS) must read the same
  //     picture sharp/libvips reads — no encoding damage, no truncation.
  //     Quality 95 lets two independent IDCTs drift a hair further apart than
  //     84 did; real damage still trips this by orders of magnitude.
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
  if (maxD > 6 || overD > npx * 0.001) await fail("second decoder disagrees with the first — encoding damage or truncated file");

  const sha = createHash("sha256").update(committed).digest("hex");
  console.log(`generate-sample-clean: committed ${OUT} ${(committed.length / 1024).toFixed(0)} KiB, sha256 ${sha}`);

  // 5. the two long-tail-page samples, through the same real end-to-end run:
  //    synthesized mark on the desk clean copy, brushed mask, on-device erase,
  //    verified export
  await generateOverlayClean(page, { name: "emoji", geometry: emojiGeometry });
  await generateOverlayClean(page, { name: "sticker", geometry: stickerGeometry });
} finally {
  await browser.close();
  server.close();
}
console.log(`generate-sample-clean: wrote ${OUT} — the site's own eraser output at full resolution, JPEG q95 (4:4:4)`);
console.log("generate-sample-clean: the clean copy's AVIF/WebP derivatives and lib/image-manifest.json are rebuilt from these bytes by the next prebuild (scripts/optimize-images.mjs)");
console.log("generate-sample-clean: wrote public/images/derived/remove-emoji-clean.w960.webp and public/images/derived/remove-sticker-clean.w960.webp — the synthesized emoji and sticker samples, cleaned by the same on-device eraser");
