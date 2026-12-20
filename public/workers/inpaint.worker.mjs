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
ort.env.logLevel = "error";
// The thread count is decided per load, not at import time: COOP/COEP ship
// with the site now, but a browser that does not honor credentialless (or a
// context served without the headers) is not crossOriginIsolated and has no
// SharedArrayBuffer, so ORT must stay single-threaded there. The safe default
// holds until the first "load" message carries the page's hint.
ort.env.wasm.numThreads = 1;

let modelBuffer = null;
let session = null;
let provider = "";
// The thread count the session actually initialized with, reported on every
// "ready" so the initialization config is assertable (numThreads > 1 when the
// page is cross-origin isolated, 1 otherwise).
let threadCount = 1;

// ORT multi-threading needs SharedArrayBuffer (present only in a
// crossOriginIsolated context) and spawns its pthread workers from wasmPaths —
// same-origin, so the COOP/COEP headers do not block them. The main thread
// hints whether its own crossOriginIsolated is live; this worker re-checks its
// own flag, so a mismatched page/worker pair can never enable threads.
// Capped at 4 (more pthreads than cores oversubscribe the CPU and slow the
// fine pass down), floored at 2 so an isolated page always runs multi-threaded.
// The worker itself stays a plain module worker ({ type: "module" }, as the
// main thread already creates it) — no change to how it loads, nor to the
// tensor and message formats the main thread consumes.
function applyThreadConfig(hint) {
  if (session) return; // a running engine keeps the thread count it has
  const isolated = self.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
  ort.env.wasm.numThreads = hint && isolated
    ? Math.min(4, Math.max(2, navigator.hardwareConcurrency || 4))
    : 1;
  threadCount = ort.env.wasm.numThreads;
  console.info(`[inpaint] crossOriginIsolated=${self.crossOriginIsolated === true} wasm numThreads=${threadCount}`);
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
    // Await the cache write: a page closed mid-write used to leave a partial
    // file whose checksum failed on the next visit. And hand the joined bytes
    // to the session — this path used to leave buf null, so createSession
    // threw on every first visit and every press rebuilt the engine inside
    // the run bound, racing the repair pass (the sample answered differently
    // visit to visit).
    await writeCache(joined);
    buf = joined.buffer;
    cached = false;
  }
  modelBuffer = buf;
  return cached;
}

async function createSession(buf) {
  // The isolated path first: providers tried in the same webgpu → wasm order
  // as always, with the thread count carried in both the env (set by
  // applyThreadConfig) and the session options. If the multi-threaded runtime
  // cannot initialize in this engine (pthread/worker support, threaded wasm
  // missing, ORT refusing the config), drop to one thread and rebuild the
  // exact way the non-isolated path always did — the feature never regresses.
  const threads = ort.env.wasm.numThreads;
  if (threads > 1) {
    try {
      session = await ort.InferenceSession.create(buf, {
        executionProviders: ["webgpu"],
        numThreads: threads,
      });
      provider = "webgpu";
      return;
    } catch {
      try {
        session = await ort.InferenceSession.create(buf, {
          executionProviders: ["wasm"],
          numThreads: threads,
        });
        provider = "wasm";
        return;
      } catch {
        console.warn("[inpaint] multi-threaded session failed; retrying single-threaded");
        ort.env.wasm.numThreads = 1;
        threadCount = 1;
      }
    }
  }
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
  postMessage({ type: "ready", provider, cached, threads: threadCount });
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
      // The page's isolation hint decides the thread count before the first
      // session is created (see applyThreadConfig); a warm engine keeps its
      // count, and a missing hint keeps today's single-threaded default.
      applyThreadConfig(msg.threads === true);
      await ensureReady();
      return;
    }
    if (msg.type === "run") {
      await ensureReady();
      // The pass is timed where it runs and the milliseconds travel back
      // with the result: the main thread sizes the working cap and the
      // stage ETA for later runs from this real measurement. A synthetic
      // probe pass run at "ready" parks this worker's single queue and
      // delays every first result by a whole inference (the regression the
      // acceptance samples caught), so the device is measured by its first
      // piece of real work instead, at no extra cost.
      let out;
      const passStart = Date.now();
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
      postMessage({ type: "result", jobId: msg.jobId, output, provider, ms: Date.now() - passStart }, [output.buffer]);
    }
  } catch (error) {
    postMessage({ type: "error", jobId: msg?.jobId ?? null, message: String(error?.message ?? error) });
  }
};
