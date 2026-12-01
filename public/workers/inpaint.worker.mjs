// LaMa inpainting session worker. The page prepares pixels (crop, resize,
// normalize) and composites the result; this worker only fetches/caches the
// model, creates the ONNX session, and runs tensors — off the main thread.
//
// Model: @fytbob/ai-models 1.0.0 (MIT), models/lama_inpaint.onnx (fp32).
// Verified against the reference pipeline: input "image" (1,3,512,512) float
// 0..1 RGB, input "mask" (1,1,512,512) float 0/1, output "output" (1,3,512,512)
// float 0..255 RGB; unmasked pixels reconstruct within ~2/255.

import * as ort from "/runtime/ort-1.23.2/ort.all.min.mjs";

const MODEL_DIR = "/runtime/lama-fp32-1.0.0";
const CACHE_FILE = "lama-fp32-1.0.0.onnx";

ort.env.wasm.wasmPaths = "/runtime/ort-1.23.2/";
// Static hosting sends no COOP/COEP, so SharedArrayBuffer is unavailable and
// ORT must stay single-threaded. SIMD is still on.
ort.env.wasm.numThreads = 1;

let modelBuffer = null;
let session = null;
let provider = "";

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function readCache(expectedBytes, expectedSha) {
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(CACHE_FILE);
    const file = await handle.getFile();
    if (file.size !== expectedBytes) return null;
    const buf = await file.arrayBuffer();
    if ((await sha256Hex(buf)) !== expectedSha) return null;
    return buf;
  } catch {
    return null; // no OPFS (private mode, quota) — download each session
  }
}

async function writeCache(buf) {
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(CACHE_FILE, { create: true });
    const writable = await handle.createWritable();
    await writable.write(buf);
    await writable.close();
  } catch {
    /* cache is best-effort */
  }
}

async function loadModel() {
  const res = await fetch(`${MODEL_DIR}/manifest.json`);
  if (!res.ok) throw new Error(`model manifest -> ${res.status}`);
  const manifest = await res.json();
  const total = manifest.bytes;
  postMessage({ type: "load-progress", stage: "model", loaded: 0, total });

  let buf = await readCache(total, manifest.sha256);
  let cached = Boolean(buf);
  if (!buf) {
    const chunks = [];
    let loaded = 0;
    for (const part of manifest.parts) {
      const partRes = await fetch(`${MODEL_DIR}/${part.name}`);
      if (!partRes.ok) throw new Error(`model part ${part.name} -> ${partRes.status}`);
      const partBuf = await partRes.arrayBuffer();
      chunks.push(partBuf);
      loaded += partBuf.byteLength;
      postMessage({ type: "load-progress", stage: "model", loaded, total });
    }
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(new Uint8Array(chunk), offset);
      offset += chunk.byteLength;
    }
    if ((await sha256Hex(joined)) !== manifest.sha256) throw new Error("model checksum mismatch after download");
    postMessage({ type: "load-progress", stage: "verify", loaded: total, total });
    writeCache(joined);
    cached = false;
  }
  modelBuffer = buf;
  return cached;
}

async function createSession(buf) {
  try {
    session = await ort.InferenceSession.create(buf, { executionProviders: ["webgpu"] });
    provider = "webgpu";
  } catch {
    session = await ort.InferenceSession.create(buf, { executionProviders: ["wasm"] });
    provider = "wasm";
  }
}

async function ensureReady() {
  if (session) return;
  const cached = await loadModel();
  postMessage({ type: "load-stage", stage: "session" });
  await createSession(modelBuffer);
  postMessage({ type: "ready", provider, cached });
}

async function runSession(image, mask, size) {
  return session.run({
    image: new ort.Tensor("float32", image, [1, 3, size, size]),
    mask: new ort.Tensor("float32", mask, [1, 1, size, size]),
  });
}

let probeMs = 0;
// The device probe: one timed pass through the model on synthetic tensors
// (the model's own fixed input size; the result is discarded). The main
// thread sizes the working copy and the stage ETA from this measurement —
// the working cap is never a fixed number. It runs once, right after the
// engine is ready, before any real run can queue behind it.
async function probeOnce() {
  if (probeMs) return;
  const side = 512;
  const image = new Float32Array(3 * side * side);
  const mask = new Float32Array(side * side);
  for (let y = side >> 2; y < side >> 1; y++) {
    for (let x = side >> 2; x < side >> 1; x++) mask[y * side + x] = 1;
  }
  const t0 = Date.now();
  await runSession(image, mask, side);
  probeMs = Date.now() - t0;
  postMessage({ type: "probe", ms: probeMs });
}

onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      await ensureReady();
      await probeOnce();
      return;
    }
    if (msg.type === "run") {
      await ensureReady();
      let out;
      try {
        out = await runSession(msg.image, msg.mask, msg.size);
      } catch (error) {
        if (provider !== "webgpu") throw error;
        // Some WebGPU builds fail at run time, not create time — fall back
        // to the CPU engine and retry this job once.
        session = null;
        await createSession(modelBuffer);
        postMessage({ type: "provider-fallback", provider });
        out = await runSession(msg.image, msg.mask, msg.size);
      }
      const output = out.output.data;
      postMessage({ type: "result", jobId: msg.jobId, output, provider }, [output.buffer]);
    }
  } catch (error) {
    postMessage({ type: "error", jobId: msg?.jobId ?? null, message: String(error?.message ?? error) });
  }
};
