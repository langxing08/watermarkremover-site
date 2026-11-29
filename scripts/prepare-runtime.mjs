// Builds dist/runtime/ — the on-device repair engine the page loads at run
// time (never part of the source tree):
//   dist/runtime/ort-1.23.2/            the onnxruntime-web engine (copied from
//                                       the pinned dependency)
//   dist/runtime/lama-fp32-1.0.0/       the LaMa inpainting model, split into
//                                       parts the page joins and checksums
//
// Sources are pinned and verified:
//   onnxruntime-web 1.23.2            (npm dependency, exact)
//   @fytbob/ai-models 1.0.0 (MIT)     tarball sha256 + model sha256 below
//
// Idempotent: a rerun skips anything whose outputs already verify, and the
// 95 MB tarball is cached under .cache/runtime-pack/ between builds.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

const ROOT = process.cwd();
const DIST = path.join(ROOT, "dist");
const CACHE = path.join(ROOT, ".cache", "runtime-pack");

const ORT_VERSION = "1.23.2";
const ORT_FILES = [
  "ort.all.min.mjs",
  "ort-wasm-simd-threaded.mjs",
  "ort-wasm-simd-threaded.wasm",
  "ort-wasm-simd-threaded.jsep.mjs",
  "ort-wasm-simd-threaded.jsep.wasm",
];

const PACK_URL = "https://registry.npmjs.org/@fytbob/ai-models/-/ai-models-1.0.0.tgz";
const PACK_SHA256 = "8756781abdd6b715c3c474f78773dd5f090ba7abeee29083cd5d79d4962e7f0a";
const MODEL_ENTRY = "package/models/lama_inpaint.onnx";
const MODEL_SHA256 = "ef3973c7704d46ffebf247b4d985ecb9d562c01cfeb1517e1d2df22f3d77475e";
const MODEL_PART_BYTES = 20 * 1024 * 1024; // each dist part stays under Cloudflare's 25 MB static file cap

const RUNTIME = path.join(DIST, "runtime");
const ORT_DIR = path.join(RUNTIME, `ort-${ORT_VERSION}`);
const MODEL_DIR = path.join(RUNTIME, "lama-fp32-1.0.0");

const sha256 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");

async function fetchTo(url, dest) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`download failed: ${url} -> ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

async function ensureEngine() {
  mkdirSync(ORT_DIR, { recursive: true });
  for (const name of ORT_FILES) {
    const src = path.join(ROOT, "node_modules", "onnxruntime-web", "dist", name);
    if (!existsSync(src)) throw new Error(`onnxruntime-web ${ORT_VERSION} is missing dist/${name} — run npm install`);
    const dest = path.join(ORT_DIR, name);
    if (!existsSync(dest) || sha256(dest) !== sha256(src)) copyFileSync(src, dest);
  }
  console.log(`prepare-runtime: engine files copied to dist/runtime/ort-${ORT_VERSION}/ (${ORT_FILES.length})`);
}

async function ensureModel() {
  mkdirSync(CACHE, { recursive: true });
  const tgz = path.join(CACHE, "ai-models-1.0.0.tgz");
  if (!existsSync(tgz) || sha256(tgz) !== PACK_SHA256) {
    console.log("prepare-runtime: fetching @fytbob/ai-models 1.0.0 (cached between builds)…");
    await fetchTo(PACK_URL, tgz);
    if (sha256(tgz) !== PACK_SHA256) throw new Error("model pack checksum mismatch");
  }
  const model = path.join(CACHE, "lama_inpaint.onnx");
  if (!existsSync(model) || sha256(model) !== MODEL_SHA256) {
    rmSync(path.join(CACHE, "package"), { recursive: true, force: true });
    execFileSync("tar", ["-xzf", tgz, "-C", CACHE, MODEL_ENTRY]);
    const extracted = path.join(CACHE, MODEL_ENTRY);
    if (sha256(extracted) !== MODEL_SHA256) throw new Error("model checksum mismatch after extract");
    renameSync(extracted, model);
    rmSync(path.join(CACHE, "package"), { recursive: true, force: true });
  }

  const size = statSync(model).size;
  const partCount = Math.ceil(size / MODEL_PART_BYTES);
  const manifestPath = path.join(MODEL_DIR, "manifest.json");
  const manifestOk = (() => {
    if (!existsSync(manifestPath)) return false;
    try {
      const m = JSON.parse(readFileSync(manifestPath, "utf8"));
      return m.bytes === size && m.sha256 === MODEL_SHA256 && Array.isArray(m.parts) && m.parts.length === partCount
        && m.parts.every((p, i) => existsSync(path.join(MODEL_DIR, p.name)) && statSync(path.join(MODEL_DIR, p.name)).size === p.bytes && p.bytes === (i < partCount - 1 ? MODEL_PART_BYTES : size - (partCount - 1) * MODEL_PART_BYTES));
    } catch {
      return false;
    }
  })();
  if (manifestOk) {
    console.log(`prepare-runtime: model parts already verified in dist/runtime/lama-fp32-1.0.0/`);
    return;
  }
  rmSync(MODEL_DIR, { recursive: true, force: true });
  mkdirSync(MODEL_DIR, { recursive: true });
  const buf = readFileSync(model);
  const parts = [];
  for (let i = 0; i < partCount; i++) {
    const name = `lama.part-${String(i).padStart(2, "0")}`;
    const chunk = buf.subarray(i * MODEL_PART_BYTES, Math.min((i + 1) * MODEL_PART_BYTES, size));
    writeFileSync(path.join(MODEL_DIR, name), chunk);
    parts.push({ name, bytes: chunk.length });
  }
  writeFileSync(manifestPath, JSON.stringify({ bytes: size, sha256: MODEL_SHA256, parts }, null, 2));
  console.log(`prepare-runtime: model split into ${partCount} parts (${(size / 1048576).toFixed(1)} MB total)`);
}

// node:fs renameSync, imported separately so the import list above stays readable
import { renameSync } from "node:fs";

try {
  await ensureEngine();
  await ensureModel();
} catch (error) {
  console.error(`prepare-runtime FAILED: ${error?.message ?? error}`);
  process.exit(1);
}
