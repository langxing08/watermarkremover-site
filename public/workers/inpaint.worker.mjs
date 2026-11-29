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
// The CPU-safe wasm engine is what a run depends on: the session a job lands
// on is wasm unless WebGPU has proven itself on a real run. Threads only when
// the page is truly cross-origin isolated (the site's Worker sends COOP/COEP,
// so SharedArrayBuffer exists); anywhere else ORT stays single-threaded. SIMD
// is still on either way.
const GPU_TIMEOUT_MS = 20000;
let modelBuffer = null;
let session = null;
let provider = "";
let gpuDead = false;
let gpuTried = false;
let singleThreadOnly = false;

function setThreads() {
  if (singleThreadOnly) {
    ort.env.wasm.numThreads = 1;
    return;
  }
  const isolated = typeof SharedArrayBuffer !== "undefined" && self.crossOriginIsolated === true;
  const cores = Math.max(1, (navigator.hardwareConcurrency || 4) - 1);
  ort.env.wasm.numThreads = isolated ? Math.min(4, cores) : 1;
}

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
    buf = joined;
    writeCache(joined);
    cached = false;
  }
  modelBuffer = buf;
  return cached;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`gpu run stalled beyond ${ms}ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

// CPU-safe wasm is the engine every run can land on. WebGPU is an accelerator
// that must prove itself: if its session can't be created, or a run fails or
// stalls, it is retired for this session and the work repeats on wasm instead
// of surfacing an error to the page.
async function createSession(buf) {
  // OPFS cache hits return an ArrayBuffer, fresh downloads a Uint8Array; ORT's
  // wasm binding takes a typed view, not a bare ArrayBuffer.
  const bytes = ArrayBuffer.isView(buf) ? buf : new Uint8Array(buf);
  setThreads();
  if (!gpuDead && !gpuTried && typeof navigator !== "undefined" && "gpu" in navigator) {
    gpuTried = true;
    try {
      session = await ort.InferenceSession.create(bytes, { executionProviders: ["webgpu"] });
      provider = "webgpu";
      return;
    } catch {
      session = null;
      gpuDead = true;
    }
  }
  session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  provider = "wasm";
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

onmessage = async (event) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      await ensureReady();
      return;
    }
    if (msg.type === "run") {
      await ensureReady();
      let out;
      try {
        out = provider === "webgpu"
          ? await withTimeout(runSession(msg.image, msg.mask, msg.size), GPU_TIMEOUT_MS)
          : await runSession(msg.image, msg.mask, msg.size);
      } catch (error) {
        if (provider === "webgpu") {
          // WebGPU created but failed — or stalled (some Chromium GPU stacks
          // hang on a 107 MB fp32 model) — at run time: retire it for this
          // session and finish this job on the CPU engine. The visitor sees
          // progress, not an error, and the first press reaches a result.
          gpuDead = true;
          session = null;
          await createSession(modelBuffer);
          postMessage({ type: "provider-fallback", provider });
          out = await runSession(msg.image, msg.mask, msg.size);
        } else if (ort.env.wasm.numThreads > 1) {
          // The threaded CPU run failed: drop to the single-threaded engine,
          // which runs everywhere, and retry this job.
          singleThreadOnly = true;
          session = null;
          await createSession(modelBuffer);
          postMessage({ type: "provider-fallback", provider });
          out = await runSession(msg.image, msg.mask, msg.size);
        } else {
          throw error;
        }
      }
      const output = out.output.data;
      postMessage({ type: "result", jobId: msg.jobId, output, provider }, [output.buffer]);
    }
  } catch (error) {
    postMessage({ type: "error", jobId: msg?.jobId ?? null, message: String(error?.message ?? error) });
  }
};
