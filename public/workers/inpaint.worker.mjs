// LaMa inpainting session worker. The page prepares pixels (crop, resize,
// normalize) and composites the result; this worker only fetches/caches the
// model, creates the ONNX session, and runs tensors — off the main thread.
//
// Model: @fytbob/ai-models 1.0.0 (MIT), models/lama_inpaint.onnx (fp32).
// Verified against the reference pipeline: input "image" (1,3,512,512) float
// 0..1 RGB, input "mask" (1,1,512,512) float 0/1, output "output" (1,3,512,512)
// float 0..255 RGB; unmasked pixels reconstruct within ~2/255.
//
// WebGPU wedging: some Chromium builds never settle InferenceSession.create
// (or session.run) with the WebGPU execution provider — the promise hangs
// forever and Dawn never throws. Every WebGPU step is therefore raced
// against a timeout; on a timeout (or a throw) the session is rebuilt on
// the CPU engine and the job retried there, and the page is told so it can
// ask later loads to skip WebGPU entirely.

import * as ort from "/runtime/ort-1.23.2/ort.all.min.mjs";

const MODEL_DIR = "/runtime/lama-fp32-1.0.0";
const CACHE_FILE = "lama-fp32-1.0.0.onnx";

// WebGPU normally creates in well under 2 s and runs in well under 5 s; a
// legit CPU run of this 512x512 model is the slow path (~40 s on one core).
const WEBGPU_CREATE_TIMEOUT_MS = 20_000;
const WEBGPU_RUN_TIMEOUT_MS = 45_000;
const WASM_RUN_TIMEOUT_MS = 140_000;

ort.env.wasm.wasmPaths = "/runtime/ort-1.23.2/";
// Static hosting sends no COOP/COEP, so SharedArrayBuffer is unavailable and
// ORT must stay single-threaded. SIMD is still on.
ort.env.wasm.numThreads = 1;

let modelBuffer = null;
let session = null;
let provider = "";
// "wasm" once WebGPU has failed or wedged here, or when the page reports a
// wedge from an earlier worker instance: skip WebGPU from then on.
let preferProvider = "";

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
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
    writeCache(joined);
    cached = false;
  }
  modelBuffer = buf;
  return cached;
}

async function createSession(buf) {
  if (preferProvider !== "wasm") {
    try {
      session = await withTimeout(
        ort.InferenceSession.create(buf, { executionProviders: ["webgpu"] }),
        WEBGPU_CREATE_TIMEOUT_MS,
        "WebGPU session create",
      );
      provider = "webgpu";
      return;
    } catch (error) {
      // Either a real create failure or a wedged create we just timed out.
      // Never touch WebGPU again in this worker.
      console.warn("[inpaint] WebGPU engine unavailable, falling back to the CPU engine:", String(error?.message ?? error));
      session = null;
      provider = "";
      preferProvider = "wasm";
    }
  }
  session = await ort.InferenceSession.create(buf, { executionProviders: ["wasm"] });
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
      if (msg.prefer === "wasm") preferProvider = "wasm";
      await ensureReady();
      return;
    }
    if (msg.type === "run") {
      await ensureReady();
      let out;
      try {
        out = await withTimeout(
          runSession(msg.image, msg.mask, msg.size),
          provider === "webgpu" ? WEBGPU_RUN_TIMEOUT_MS : WASM_RUN_TIMEOUT_MS,
          `${provider || "cpu"} session run`,
        );
      } catch (error) {
        if (provider !== "webgpu") throw error;
        // Some WebGPU builds fail at run time (or wedge until the timeout)
        // — fall back to the CPU engine and retry this job once.
        console.warn("[inpaint] WebGPU run failed, retrying on the CPU engine:", String(error?.message ?? error));
        session = null;
        provider = "";
        preferProvider = "wasm";
        await createSession(modelBuffer);
        postMessage({ type: "provider-fallback", provider });
        out = await withTimeout(runSession(msg.image, msg.mask, msg.size), WASM_RUN_TIMEOUT_MS, "wasm session run");
      }
      const output = out.output.data;
      postMessage({ type: "result", jobId: msg.jobId, output, provider }, [output.buffer]);
    }
  } catch (error) {
    postMessage({ type: "error", jobId: msg?.jobId ?? null, message: String(error?.message ?? error) });
  }
};
