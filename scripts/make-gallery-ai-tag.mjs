#!/usr/bin/env node
// Rebuilds public/images/gallery-ai-tag.png — the third use-case card's
// picture. The previous file was an AI-generated Wikimedia Commons image
// ("Gare au Gorille") whose corner badge was ChatGPT's real logo: a real
// brand mark on a picture with a murky licence, so the repair replaced it.
//
// The replacement is a real public-domain photograph — Mulberry Street,
// New York, c1900, Detroit Publishing Co. via the Library of Congress
// (Wikimedia Commons, licence "Public domain", published long before 1929,
// not AI-generated) — carrying a fictional, synthetic corner badge drawn by
// this script: a plain round "AI" roundel with two four-point sparkles, the
// letters as stroke paths so no font and no brand's mark is involved.
//
// Reproduce: node scripts/make-gallery-ai-tag.mjs
// The source is fetched once into .cache/gallery-src/ and checked against the
// pinned sha256 below; the card is written as JPEG quality 84, progressive,
// 4:4:4, under the .png name — the byte convention every card image on this
// site uses. The prebuild (scripts/optimize-images.mjs) rebuilds the derived
// AVIF/WebP variants from the new bytes.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const SOURCE_URL =
  "https://upload.wikimedia.org/wikipedia/commons/3/3a/Mulberry_Street_NYC_c1900_LOC_3g04637u.jpg";
const SOURCE_SHA256 = "d710eddbd1e325c2fc0ec8eb707be9ecb3db433ea04c1b9158d185e9e5c870eb";
const CACHE = ".cache/gallery-src/mulberry-street-c1900.jpg";
const OUT = "public/images/gallery-ai-tag.png";
const W = 960;
const H = 640;
const UA = "Mozilla/5.0 (compatible; shipsite-repair/1.0; asset rebuild)";

// Fictional corner badge, bottom-left. A plain circle, the letters "AI" as
// three stroke paths (an "A" with crossbar, an "I"), and two four-point
// sparkles — generic generative-AI iconography, imitating no real product.
const BADGE_SVG = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
  <g transform="translate(56,584)">
    <circle r="34" fill="#f5f2ea" opacity="0.94"/>
    <circle r="34" fill="none" stroke="#20242b" stroke-width="3.5"/>
    <g stroke="#20242b" stroke-width="5" stroke-linecap="round" fill="none">
      <path d="M -19 13 L -7.5 -14 L 4 13"/>
      <path d="M -14 4 L -2 4"/>
      <path d="M 13.5 -14 L 13.5 13"/>
    </g>
    <path d="M 27 -25 l 3.2 7.4 7.4 3.2 -7.4 3.2 -3.2 7.4 -3.2 -7.4 -7.4 -3.2 7.4 -3.2 z" fill="#f5f2ea" stroke="#20242b" stroke-width="1.6"/>
    <path d="M 40 -41 l 2.1 4.9 4.9 2.1 -4.9 2.1 -2.1 4.9 -2.1 -4.9 -4.9 -2.1 4.9 -2.1 z" fill="#f5f2ea" stroke="#20242b" stroke-width="1.3"/>
  </g>
</svg>`;

if (!existsSync(CACHE)) {
  mkdirSync(".cache/gallery-src", { recursive: true });
  const res = await fetch(SOURCE_URL, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`source download -> ${res.status}`);
  writeFileSync(CACHE, Buffer.from(await res.arrayBuffer()));
}

const src = readFileSync(CACHE);
const sha = createHash("sha256").update(src).digest("hex");
if (sha !== SOURCE_SHA256) {
  throw new Error(`source sha256 ${sha} != pinned ${SOURCE_SHA256} — do not ship unpinned bytes`);
}

const out = await sharp(src)
  .resize(W, H, { fit: "cover" })
  .composite([{ input: Buffer.from(BADGE_SVG), top: 0, left: 0 }])
  .jpeg({ quality: 84, progressive: true, chromaSubsampling: "4:4:4" })
  .toBuffer();
writeFileSync(OUT, out);

const md5 = createHash("md5").update(out).digest("hex");
console.log(`wrote ${OUT}: ${out.length} bytes, md5 ${md5} (vision-manifest sourceEtag), sha256 ${createHash("sha256").update(out).digest("hex")}`);
