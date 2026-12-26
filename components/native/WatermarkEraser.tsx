"use client";
import { fmt, bytesShort } from "./fmt";
import "./tool-loop.css";

// The on-device watermark eraser: drop a photo, paint over the mark (brush,
// rectangle, auto-detect), and a LaMa inpainting model repairs the area on
// this device. Pixels never leave the browser — the model runs in a module
// worker (public/workers/inpaint.worker.mjs) with the ONNX runtime served
// from /runtime/ort-*/ and the model from /runtime/lama-fp32-*/ (both built
// by scripts/prepare-runtime.mjs).
//
// Pixel convention verified against the model in .cache/lama-check: input
// tensors are 0..1 RGB (1,3,512,512) + 0/1 mask (1,1,512,512); the output is
// 0..255 RGB (1,3,512,512). Unmasked pixels are kept from the original.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { UiStrings } from "../../lib/ui-strings";
import { downloadBlob } from "../../lib/safe-download";
import { stashMetadataHandoff } from "../../lib/handoff";
import { trackTask, trackToolOutcome } from "../../lib/analytics";
import { precheckAccept, type AcceptPrecheck } from "../../lib/accept";
import {
  FAILURE_COPY,
  TRANSIENT_FAILURE_REASONS,
  asFailureReason,
  classifyFailure,
  prewarmEnginesOnIdle,
  enginePrewarmState,
  engineWorkers,
  whenEnginePrewarmReady,
  type CapabilityFailureReason,
} from "../../lib/capability-runtime";
import CompareSlider from "./CompareSlider";

type Phase = "empty" | "editing" | "working" | "done";
type PaintTool = "brush" | "rect" | "eraser";
type MaskOp =
  | { kind: "stroke"; erase: boolean; w: number; pts: number[] }
  | { kind: "rect"; x0: number; y0: number; x1: number; y1: number };
type Region = { x: number; y: number; w: number; h: number };

// A failed run's visible exit (2026-12-11 change: every run ends with a
// result): the catalogue reason and its reasonKey, whether the automatic
// retry already ran inside the run, and whether the loaded input is still
// on screen for the one-click retry.
type RunFailure = {
  reason: CapabilityFailureReason;
  reasonKey: string;
  retried: boolean;
  canRetry: boolean;
};

// The failure card's copy: the catalogue's reasonKey mapped to this site's
// own words (lib/ui-strings), so every failed run names its cause in place.
function failureCopy(reason: CapabilityFailureReason, t: UiStrings): string {
  switch (reason) {
    case "unsupported-format":
      return t.failUnsupportedFormat;
    case "too-large":
      return t.failTooLarge;
    case "timeout":
      return t.failTimeout;
    case "network":
      return t.failNetwork;
    case "provider-error":
      return t.failProvider;
    case "model-load":
      return t.failModelLoad;
    case "storage-unavailable":
      return t.failStorage;
    case "invalid-input":
      return t.failInvalidInput;
    default:
      return t.failUnknown;
  }
}

export type ToolExample = {
  src: string;
  alt: string;
  /** fractional mask rect (0..1 of image size) painted for the visitor */
  mask?: { x: number; y: number; w: number; h: number };
};

// The rarely used post-run controls collapse into one group; the label is
// tool chrome, not page copy.
const MORE_OPTIONS = "More options";

// The budget fallback's continue-wait chrome (like MORE_OPTIONS, tool chrome
// rather than page copy — no UiStrings key exists for this state). The fine
// wait's progress text is bound to the engine's real step out of a fixed
// step count; the only percent ever shown comes from the model download's
// real byte counter.
const REFINE_STEPS = 3;
const REFINE_OFFER_NOTE =
  "This is the quick result. Keep waiting and the fine engine replaces it — this copy stays downloadable meanwhile.";
const REFINE_BUTTON_LABEL = "Continue waiting for the fine result";
const REFINE_CANCEL_LABEL = "Cancel";
const REFINE_CANCELLED_NOTE = "Fine wait cancelled — the quick result is kept and stays downloadable.";
const REFINE_FAILED_NOTE = "The fine engine did not finish — the quick result is kept and stays downloadable.";
const REFINE_DONE_NOTE = "Fine result ready — it replaced the quick pass.";
const REFINE_STEP_LOAD = "Reloading the fine model";
const REFINE_STEP_SESSION = "Starting the fine engine session";
const REFINE_STEP_INFER = "Running the fine inpainting pass";
// The waited-for fine pass gets a longer silence bound than the in-run
// attempt (45 s): the visitor explicitly opted into waiting. Past it the
// quick result simply stays.
const REFINE_STALL_MS = 90_000;

// Clear/reset press chrome (2026-12-18 patrol): Clear mask and Undo are
// never disabled and never answer a press with silence — an empty control
// says so in the status line, a real one acts and confirms briefly. Like
// MORE_OPTIONS these lines are tool chrome: no UiStrings key exists for
// them (the tool's own copy is English, so the hints are English too).
const CLEAR_EMPTY_NOTE = "No mask to clear yet — paint over the mark or run Auto-detect first.";
const CLEAR_DONE_NOTE = "Mask cleared — the photo is untouched.";
const UNDO_EMPTY_NOTE = "Nothing to undo yet — no edits on the mask.";
// Start over never wipes silently: the first press arms the reset (the
// primary relabels and lights its border), the second press inside the arm
// window performs it, and a lapse keeps everything exactly as it was.
const START_OVER_ARMED_LABEL = "Tap Start over again";
const START_OVER_ARM_MS = 6_000;
const START_OVER_DONE_NOTE = "Cleared — choose a photo to begin again.";
const START_OVER_NOTHING_NOTE = "Nothing to start over yet — no photo or edits to clear.";
// Working-phase press chrome (2026-12-19 patrol): during a run the primary
// starts no second job, but it never answers a press with silence either —
// the status line says the run is live and where to watch it.
const WORKING_PRESS_NOTE =
  "Already working on your photo — one run at a time; the progress panel tracks every stage.";

// Reading-window chrome (2026-12-24 patrol): a chosen photo decodes for a
// moment before the editor canvas fills in (the editor mounts first, so the
// primary exists at once). Every control answers a press inside that window
// with this line — never silence, never a dead click; the primary goes one
// step further and finishes the job it was pressed for the moment the photo
// lands.
const READING_NOTE =
  "Reading your photo — the removal starts the moment it's on screen.";
// Busy-wait chrome (dead-click change, engine prewarm): a press landing
// while the shared warm-up runs is kept and queued — the progress panel
// names the warm-up instead of pretending the engine is already live.
const WARMING_NOTE =
  "Warming up the on-device engine — your run starts the moment it's ready.";

const S = 512; // model input size
const MAX_PIXELS = 80_000_000; // refusal bound (the dropzone states 80 MP)

// Race a promise against a wall-clock deadline (P28: no frozen wait — a
// hung decode rejects into the file's own error path instead of waiting).
function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("deadline")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

const HOLD_PIXELS = 40_000_000; // photos above this are brought down once, at decode, so the run still finishes and delivers (P28)
const WORKING_MAX = 4096; // working-copy cap at load (P27): detection, the mask read and the engine crop run on this size — the export composites back to the photo's own resolution (origFullRef)
const DISPLAY_MAX = 560; // display canvas width in CSS px
const DISPLAY_MAX_H = 300; // display canvas height cap — the measured-budget gate: the loop must fit 900px at 1440x900 (420 measured the loop at 992px)
const ACCEPT = ".png,.jpg,.jpeg,.webp,.bmp,.heic,.heif,image/png,image/jpeg,image/webp,image/bmp";
// 45 s: one real inference measures ~25 s single-threaded; the old 30 s sat
// inside its margin and could reject a healthy pass mid-run.
const INPAINT_STALL_MS = 45_000; // a run silent this long is wedged: reject so the bound below can take over
// 60 s: one cold engine attempt (session create + one inference) measured
// ~25-33 s on the QA box (4 cores, single-threaded wasm). The old 25 s floor
// sat inside the real pass, so the bound raced the engine and the same
// sample answered differently visit to visit.
const WORKER_RUN_BOUND_MS = 60_000; // one engine attempt's hard bound: past it the in-page repair pass finishes the run
const LOAD_STALL_MS = 90_000; // a load with no progress for this long is wedged: reject so the next attempt rebuilds
// P25 bounds that are NEVER re-armed. The stall watch above is re-armed by
// every progress event, so a slowly trickling model download never trips it
// and the run hung for 275 s on a 6.2 MB photo with no result (real-use
// finding). Past either bound the run abandons the engine and finishes
// through the in-page repair pass — a real, downloadable result.
const LOAD_BUDGET_MS = 60_000;
const RUN_TOTAL_MS = 150_000; // the job's hard bound (the real-use budget is 275 s): past it the run stops and the bounded in-page repair finishes with the best available result (P27)
const DECODE_BOUND_MS = 45_000; // decode with a deadline: a pathological image rejects honestly instead of hanging the loop with nothing to show
const EXPORT_BOUND_MS = 75_000; // a full-resolution PNG encode is bounded; past it the export falls back to JPEG at the same resolution

// Arms the run's two overall deadlines in a dedicated worker whose timers
// Chromium does not throttle in a hidden or background tab (window timers
// there can be delayed to once a minute, which once let a run outlive every
// bound with nothing on screen — the ~275 s real-use hang). Returns null
// when workers are unavailable; the window timers remain as the fallback.
function startWatchdog(onFire: (id: string) => void): Worker | null {
  let w: Worker;
  try {
    w = new Worker("/workers/watchdog.worker.js");
  } catch {
    return null;
  }
  w.onmessage = (event: MessageEvent) => {
    const msg = event.data as { type?: string; id?: string } | null;
    if (msg?.type === "fire" && typeof msg.id === "string") onFire(msg.id);
  };
  return w;
}

type RunStage = "prepare" | "load" | "session" | "repair" | "finish" | "done";

type Progress = {
  label: string;
  sub?: string;
  percent: number | null; // determinate 0..100, null = indeterminate
  stage: RunStage;
};

// The budget fallback's continue-wait line: the fine engine's real step out
// of its fixed step count, a percent only while a real byte counter drives
// it, and real elapsed seconds.
type RefineProgress = {
  step: number;
  steps: number;
  label: string;
  percent: number | null;
  elapsed: number;
};

// Everything the fine continuation needs after the budget fallback has
// delivered the quick copy: the bounded crop, its original tensors kept as
// bytes (rebuilt per attempt — posted tensors detach), and the working-size
// mask snapshot the fine composite feathers with.
type FinePending = {
  crop: Region;
  input: Uint8Array;
  maskBytes: Uint8Array;
  maskSnap: HTMLCanvasElement;
};

// which of the panel's four step chips each stage lights up
const STAGE_STEP: Record<RunStage, number> = {
  prepare: 0,
  load: 1,
  session: 1,
  repair: 2,
  finish: 3,
  done: 4,
};

// The page-level pre-init trigger (dead-click change): SynthidRemoverPage
// and the erase variant pages render this so the page mount itself arms the
// shared idle engine warm-up (lib/capability-runtime). It renders nothing,
// and prewarmEnginesOnIdle is idempotent and page-wide, so this coalesces
// with this component's own mount call into one schedule, one worker and
// one model download — never a second fetch.
export function EnginePrewarm() {
  useEffect(() => {
    prewarmEnginesOnIdle();
  }, []);
  return null;
}

export default function WatermarkEraser({
  strings,
  examples = [],
  metadataHref,
  variantPreset,
  hosted,
  active = true,
  hostFile,
  onHostFile,
  onHostClear,
  onPickShared,
  onRequestMetadata,
  onCheckMetadata,
  panelId,
  tabId,
}: {
  strings: UiStrings;
  examples?: ToolExample[];
  metadataHref?: string;
  // Inert by design: names the variant page the tool is mounted on
  // (data attribute only). The state machine is shared with home, untouched.
  variantPreset?: string;
  // Hosted inside HomeToolCard (P25): no card chrome, no own empty dropzone;
  // the host owns the one picker and hands files down through hostFile, so
  // the same photo serves both modes without a second pick.
  hosted?: boolean;
  active?: boolean;
  hostFile?: { file: File; key: number; autoRun?: boolean } | null;
  onHostFile?: (file: File) => void;
  onHostClear?: () => void;
  onPickShared?: () => void;
  // hosted: the result's metadata hand-off switches the host's mode in place
  onRequestMetadata?: () => void;
  // hosted: "Check it →" hands the finished clean copy over and asks the
  // metadata pane to run its report on it at once
  onCheckMetadata?: (file: File) => void;
  // hosted inside the home card's switch: the pane presents as the tab panel
  // the mode tab controls (role + aria-labelledby), so assistive tech — and
  // QA's probe, which opens a tool in a closed tab panel by clicking its tab
  // like a visitor would — can reach it from the default erase view.
  panelId?: string;
  tabId?: string;
}) {
  const t = strings;
  // The file this pane last adopted or pushed up: the host's key may change
  // for the same File object (this pane's own pick), and re-adopting it
  // would restart the flow and drop the suggested mask.
  const lastFileRef = useRef<File | null>(null);
  const [phase, setPhase] = useState<Phase>("empty");
  const [tool, setTool] = useState<PaintTool>("brush");
  const [brushDisplay, setBrushDisplay] = useState(36);
  const [dragOver, setDragOver] = useState(false);
  const [autoDetecting, setAutoDetecting] = useState(false);
  // Visible honest state for the result card: the sharper engine pass failed
  // (or answered without doing the work) and the on-device repair pass
  // produced the delivered pixels. Success captions never paper over it.
  const [engineNote, setEngineNote] = useState(false);
  const [hasMask, setHasMask] = useState(false);
  const [undoCount, setUndoCount] = useState(0);
  // Start over's two-press confirm: armed relabels the done-phase primary;
  // a lapse or leaving the done phase disarms it (see the arm effect below).
  const [startOverArmed, setStartOverArmed] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  // the decode window's visible busy state (dead-click change): true from
  // the moment a file is chosen until its photo lands (or is refused), so
  // the editor shows the spinner chip instead of a silent canvas while the
  // primary and every control stay clickable
  const [reading, setReading] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [statusBad, setStatusBad] = useState(false);
  // The failed run's in-place exit: the named reason and the one-click retry
  // over the input that is still loaded — never a silent stop, never a
  // cleared canvas (2026-12-11 change).
  const [failure, setFailure] = useState<RunFailure | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [fileInfo, setFileInfo] = useState<{ name: string; bytes: number } | null>(null);
  const [result, setResult] = useState<{
    url: string;
    originalUrl: string;
    w: number;
    h: number;
    before: number;
    after: number;
    seconds: number;
  } | null>(null);
  const [toggleOriginal, setToggleOriginal] = useState(false);
  // The budget fallback's "continue waiting for the fine result" state: the
  // offer (payload ready), the wait's live progress, and the wait's visible
  // on/off. The quick result stays on screen and downloadable the whole
  // time; only a proven fine answer replaces it.
  const [refineOffer, setRefineOffer] = useState(false);
  const [refining, setRefining] = useState(false);
  const [refineProgress, setRefineProgress] = useState<RefineProgress | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (!pickerOpen) return;
    const clear = () => setPickerOpen(false);
    window.addEventListener("focus", clear);
    const timer = window.setTimeout(clear, 20000);
    return () => { window.removeEventListener("focus", clear); window.clearTimeout(timer); };
  }, [pickerOpen]);
  // The Start over arm window: it lapses on its own (nothing wiped, the
  // button returns to "Start over"), and leaving the done phase — a sample
  // pressed, Fix more, a new photo — disarms at once, so the armed label can
  // never leak onto a later phase's primary.
  useEffect(() => {
    if (!startOverArmed) return;
    if (phase !== "done") {
      setStartOverArmed(false);
      return;
    }
    const timer = window.setTimeout(() => setStartOverArmed(false), START_OVER_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [startOverArmed, phase]);
  const viewRef = useRef<HTMLCanvasElement>(null);
  const baseRef = useRef<HTMLCanvasElement | null>(null);
  const origRef = useRef<HTMLCanvasElement | null>(null);
  const maskRef = useRef<HTMLCanvasElement | null>(null);
  const scratchARef = useRef<HTMLCanvasElement | null>(null);
  const scratchBRef = useRef<HTMLCanvasElement | null>(null);
  // the pristine full-resolution copy of the loaded photo: never painted on,
  // only receives the repaired patch at its native scale — the download's
  // source, so the clean copy keeps the photo's own pixel dimensions while
  // the bounded working copy keeps the run inside its budget
  const origFullRef = useRef<HTMLCanvasElement | null>(null);
  const naturalRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const workerRef = useRef<Worker | null>(null);
  const opsRef = useRef<MaskOp[]>([]);
  // The device measurement: the milliseconds of the engine's most recent
  // real pass, reported back with each result. The working copy is sized
  // from that measurement — never from a fixed cap: it starts at 900 px
  // and grows only when the measured pass allows it. No synthetic probe
  // pass is ever queued ahead of a real run: a full model pass parked in
  // the worker's single message queue delayed every first result by a
  // whole inference and regressed the acceptance samples, so the device is
  // measured by its first piece of real work instead. The export still
  // composites back through the mask at the photo's own resolution, so the
  // cap only sizes the editing surfaces, never the delivered pixels.
  const probeMsRef = useRef<number | null>(null);
  const workingCap = () => {
    const probe = probeMsRef.current;
    if (probe == null) return 900;
    if (probe <= 2_500) return 1_440;
    if (probe <= 5_000) return 1_152;
    return 900;
  };
  // The engine attempt's hard bound adapts to the same measured pass: three
  // of them, never below the static floor, never above 90 s — a slow device
  // still gets the engine's result instead of being bounced to the faster
  // in-page fill. A cold first run (nothing measured yet) holds the static
  // floor, the same bound the samples passed under.
  const engineBoundMs = () => {
    const probe = probeMsRef.current;
    if (probe == null) return WORKER_RUN_BOUND_MS;
    return Math.min(Math.max(probe * 3, WORKER_RUN_BOUND_MS), 90_000);
  };
  const imgRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const displayWRef = useRef(0);
  const activeOpRef = useRef<MaskOp | null>(null);
  const jobIdRef = useRef(0);
  const rateRef = useRef<{ loaded: number; at: number; bps: number } | null>(null);
  const readyRef = useRef<{ resolve: () => void; reject: (e: unknown) => void } | null>(null);
  const providerRef = useRef<string | null>(null);
  const loadingRef = useRef<Promise<void> | null>(null);
  // the adopted shared-prewarm engine (dead-click change): once a run rides
  // the warmed worker, later loadModel calls short-circuit on this flag —
  // the shared warm attempt consumed the worker's "ready" message, so
  // providerRef stays unset and the quiet status line carries no provider
  // word on that path
  const adoptedPrewarmRef = useRef(false);
  // a join parked on the shared warm-up: resetEngine clears it so a warm
  // attempt landing after a mid-wait reset can never re-arm a terminated
  // worker
  const joinInFlightRef = useRef(false);
  const loadWatchRef = useRef<number | null>(null);
  const runMapRef = useRef(
    new Map<number, { resolve: (out: Float32Array) => void; reject: (e: unknown) => void; timer: number }>()
  );
  const elapsedTimerRef = useRef<number | null>(null);
  // the file a change/drop just delivered, held until applyImage lands so a
  // press that arrives while decoding still completes the job (one primary)
  const pendingFileRef = useRef<File | null>(null);
  // that read (decode) while it is in flight: a primary press landing inside
  // the decode window awaits this promise and still runs the job — the
  // 2026-12-24 patrol's dead click was exactly this press dying in run's
  // not-ready guard while the photo was still decoding
  const readInFlightRef = useRef<Promise<boolean> | null>(null);
  // the finished run's clean copy as a real File, ready for the "Check it →"
  // hand-off; rebuilt by every finishing path below
  const cleanFileRef = useRef<File | null>(null);
  // the budget fallback keeps what a later fine pass needs, the wait's
  // in-flight markers, and the cancel plumbing (a reject function the
  // wait's raced promises share)
  const fineRef = useRef<FinePending | null>(null);
  const refiningRef = useRef(false);
  const refineActiveRef = useRef(false);
  const refineCancelRef = useRef<((reason?: unknown) => void) | null>(null);

  const ensureScratch = useCallback(() => {
    if (!baseRef.current) baseRef.current = document.createElement("canvas");
    if (!origRef.current) origRef.current = document.createElement("canvas");
    if (!maskRef.current) maskRef.current = document.createElement("canvas");
    if (!scratchARef.current) scratchARef.current = document.createElement("canvas");
    if (!scratchBRef.current) scratchBRef.current = document.createElement("canvas");
    if (!origFullRef.current) origFullRef.current = document.createElement("canvas");
  }, []);

  // ---- worker wiring ----------------------------------------------------

  // A model load that stops answering must never hang the loop: the watch
  // rejects the pending load so the next attempt rebuilds the engine.
  const clearLoadWatch = useCallback(() => {
    if (loadWatchRef.current != null) {
      window.clearTimeout(loadWatchRef.current);
      loadWatchRef.current = null;
    }
  }, []);
  const armLoadWatch = useCallback(() => {
    if (loadWatchRef.current != null) window.clearTimeout(loadWatchRef.current);
    loadWatchRef.current = window.setTimeout(() => {
      loadWatchRef.current = null;
      const err = new Error("engine load stalled");
      readyRef.current?.reject(err);
      readyRef.current = null;
      loadingRef.current = null;
    }, LOAD_STALL_MS);
  }, []);

  // One wiring for both origins of an inpaint worker: a fresh one from
  // ensureWorker, or the shared runtime's already-warm instance being
  // adopted (dead-click change) — identical handlers either way.
  const wireInpaintWorker = useCallback((worker: Worker) => {
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.type === "load-progress") {
        armLoadWatch();
        // A refine wait owns the progress surface while it runs: the same
        // real byte counters drive its step-1 percent instead of the main
        // run's panel.
        if (refineActiveRef.current) {
          const total = msg.total || 1;
          const pct = Math.min(100, Math.round((msg.loaded / total) * 100));
          setRefineProgress((prev) =>
            prev ? { ...prev, percent: Math.max(prev.percent ?? 0, 6 + pct * 0.6) } : prev,
          );
          return;
        }
        const now = performance.now();
        const prev = rateRef.current;
        if (prev && msg.loaded > prev.loaded) {
          const dt = (now - prev.at) / 1000;
          if (dt > 0.2) {
            const bps = (msg.loaded - prev.loaded) / dt;
            rateRef.current = { loaded: msg.loaded, at: now, bps: prev.bps * 0.6 + bps * 0.4 };
          } else {
            rateRef.current = { ...prev, loaded: msg.loaded };
          }
        } else if (!prev) {
          rateRef.current = { loaded: msg.loaded, at: now, bps: 0 };
        }
        const total = msg.total || 1;
        const pct = Math.min(100, Math.round((msg.loaded / total) * 100));
        let sub: string | undefined;
        const rate = rateRef.current?.bps ?? 0;
        if (rate > 0 && msg.loaded < total) {
          sub = fmt(t.eta, Math.max(1, Math.ceil((total - msg.loaded) / rate)));
        }
        setProgress({
          label: fmt(t.stageModel, Math.round(msg.loaded / 1048576), Math.round(total / 1048576)),
          sub,
          percent: 5 + pct * 0.6,
          stage: "load",
        });
        return;
      }
      if (msg.type === "load-stage") {
        armLoadWatch();
        // refine wait: the session step is a real worker event
        if (refineActiveRef.current) {
          setRefineProgress((prev) =>
            prev ? { ...prev, step: 2, label: REFINE_STEP_SESSION, percent: Math.max(prev.percent ?? 0, 72) } : prev,
          );
          return;
        }
        setProgress({ label: t.stageSession, percent: 66, stage: "session" });
        return;
      }
      if (msg.type === "ready") {
        providerRef.current = msg.provider ?? null;
        setProvider(msg.provider);
        setProgress({ label: t.stageModelCached, percent: 68, stage: "load" });
        clearLoadWatch();
        readyRef.current?.resolve();
        readyRef.current = null;
        loadingRef.current = null;
        return;
      }
      if (msg.type === "result") {
        // The pass's real milliseconds: the working cap and the stage ETA
        // for later runs learn from the work this device actually did.
        if (typeof msg.ms === "number") probeMsRef.current = msg.ms;
        const pending = runMapRef.current.get(msg.jobId);
        if (pending) {
          runMapRef.current.delete(msg.jobId);
          window.clearTimeout(pending.timer);
          pending.resolve(msg.output as Float32Array);
        }
        return;
      }
      if (msg.type === "error") {
        const err = new Error(msg.message || "worker error");
        if (msg.jobId != null && runMapRef.current.has(msg.jobId)) {
          const pending = runMapRef.current.get(msg.jobId)!;
          runMapRef.current.delete(msg.jobId);
          window.clearTimeout(pending.timer);
          pending.reject(err);
        } else {
          clearLoadWatch();
          readyRef.current?.reject(err);
          readyRef.current = null;
          loadingRef.current = null;
        }
      }
    };
    worker.onerror = () => {
      // A worker that never ran (script load refusal) must not stay cached
      // as the engine: drop it so the next ensureWorker builds a fresh one.
      const err = new Error("worker failed to load");
      clearLoadWatch();
      readyRef.current?.reject(err);
      readyRef.current = null;
      loadingRef.current = null;
      workerRef.current = null;
      // the adopted shared-prewarm engine died with it: the next load must
      // rebuild instead of short-circuiting on the adoption flag
      adoptedPrewarmRef.current = false;
    };
  }, [t, armLoadWatch, clearLoadWatch]);

  const ensureWorker = useCallback((): Worker => {
    if (workerRef.current) return workerRef.current;
    const worker = new Worker("/workers/inpaint.worker.mjs", { type: "module" });
    wireInpaintWorker(worker);
    workerRef.current = worker;
    return worker;
  }, [wireInpaintWorker]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
      if (elapsedTimerRef.current) window.clearInterval(elapsedTimerRef.current);
    };
  }, []);

  // The engine load a press needs (2026-12-24 patrol; dead-click change):
  // a cold first run and a warm-up still in flight resolve through the same
  // promise. The shared idle prewarm — armed at mount by the effect below,
  // and by the SynthID and variant pages themselves — is joined mid-flight
  // and its warmed worker adopted for the run, so a first press never
  // starts a second download; anything else loads here on demand. Never a
  // mount-time fetch, and no probe pass is queued: the device is still
  // measured by its first real piece of work. A failed or stalled load
  // cleans itself up through the stall watch, so a later press still loads
  // on demand.
  const loadModel = useCallback(async () => {
    if (providerRef.current || adoptedPrewarmRef.current) return;
    if (!loadingRef.current) {
      loadingRef.current = new Promise<void>((resolve, reject) => {
        void (async () => {
          try {
            // A press arriving while the shared warm-up is scheduled or
            // running joins that same warm attempt — one download, one
            // worker, the press kept and queued (the owner's rule: busy is
            // feedback, never a lock). The panel's bar goes indeterminate
            // on the warm line while the shared load owns the worker's
            // messages; a warm-up that failed or stalled hands straight
            // back to this component's own on-demand load, the exact path
            // runs already take.
            const warm = enginePrewarmState();
            if (warm === "scheduled" || warm === "warming") {
              joinInFlightRef.current = true;
              setProgress((current) =>
                current
                  ? { ...current, label: WARMING_NOTE, percent: null, stage: "load" }
                  : current,
              );
              const warmed = await whenEnginePrewarmReady();
              const prewarmed = warmed ? engineWorkers().inpaint : null;
              if (joinInFlightRef.current && prewarmed) {
                wireInpaintWorker(prewarmed);
                workerRef.current = prewarmed;
                adoptedPrewarmRef.current = true;
                joinInFlightRef.current = false;
                resolve();
                return;
              }
              joinInFlightRef.current = false;
            }
            const worker = ensureWorker();
            readyRef.current = { resolve, reject };
            // The page knows whether cross-origin isolation is live; the hint
            // lets the worker pick its thread count deterministically (it may
            // ignore it and choose on its own).
            worker.postMessage({ type: "load", threads: self.crossOriginIsolated === true });
            armLoadWatch();
          } catch (error) {
            reject(error);
          }
        })();
      });
    }
    await loadingRef.current;
  }, [ensureWorker, armLoadWatch, wireInpaintWorker]);

  // Engine pre-init at idle (2026-12-24 patrol, the P0 direction-1 fix,
  // now carried by the shared runtime primitive): mounting the tool arms
  // the idle warm-up — never a mount-time fetch, never blocking first
  // paint — so the visitor's first press meets a warm engine instead of a
  // download. The work stays inside the worker (fetch, cache, session
  // create); the SynthID and variant pages trigger the same shared warm-up,
  // and every entry coalesces into one schedule, one worker and one model
  // download. A press arriving mid-warm joins that same load through
  // loadModel above; a failed or stalled warm-up blocks nothing — the
  // on-demand load, the exact path a run already takes, stays the fallback.
  useEffect(() => {
    prewarmEnginesOnIdle();
  }, []);

  // ---- view drawing -----------------------------------------------------

  const drawView = useCallback(() => {
    const view = viewRef.current;
    const base = baseRef.current;
    const mask = maskRef.current;
    if (!view || !base || !mask || !imgRef.current.w) return;
    const { w, h } = imgRef.current;
    const container = view.parentElement;
    const cssW = Math.max(200, Math.min(DISPLAY_MAX, (container?.clientWidth ?? DISPLAY_MAX) - 2));
    // cap the height too, so a tall photo shrinks in width instead of
    // pushing the action row and the downloads below the fold
    const cssH = Math.max(60, Math.min(DISPLAY_MAX_H, Math.round((cssW * h) / w)));
    const cssWFit = Math.max(200, Math.min(cssW, Math.round((cssH * w) / h)));
    if (view.width !== cssWFit || view.height !== cssH) {
      view.width = cssWFit;
      view.height = cssH;
    }
    displayWRef.current = cssWFit;
    const ctx = view.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.drawImage(base, 0, 0, w, h, 0, 0, cssW, cssH);
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.drawImage(mask, 0, 0, w, h, 0, 0, cssW, cssH);
    ctx.restore();
  }, []);

  const drawOpToMask = useCallback((op: MaskOp) => {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = "erase" in op && op.erase ? "destination-out" : "source-over";
    ctx.strokeStyle = "#f0b429";
    ctx.fillStyle = "#f0b429";
    ctx.lineWidth = "w" in op ? op.w : 1;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (op.kind === "stroke") {
      ctx.beginPath();
      for (let i = 0; i < op.pts.length; i += 2) {
        if (i === 0) ctx.moveTo(op.pts[0], op.pts[1]);
        else ctx.lineTo(op.pts[i], op.pts[i + 1]);
      }
      // a single tap should still leave a dot
      if (op.pts.length === 2) {
        ctx.lineTo(op.pts[0] + 0.01, op.pts[1] + 0.01);
      }
      ctx.stroke();
    } else {
      const x = Math.min(op.x0, op.x1);
      const y = Math.min(op.y0, op.y1);
      const w = Math.abs(op.x1 - op.x0);
      const h = Math.abs(op.y1 - op.y0);
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }, []);

  const scanHasMask = useCallback(() => {
    const mask = maskRef.current;
    if (!mask || !imgRef.current.w) {
      setHasMask(false);
      return;
    }
    const probe = document.createElement("canvas");
    probe.width = 96;
    probe.height = Math.max(8, Math.round(96 * imgRef.current.h / imgRef.current.w));
    const ctx = probe.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(mask, 0, 0, probe.width, probe.height);
    const data = ctx.getImageData(0, 0, probe.width, probe.height).data;
    let found = false;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 40) {
        found = true;
        break;
      }
    }
    setHasMask(found);
  }, []);

  const replayMask = useCallback(() => {
    const mask = maskRef.current;
    if (!mask) return;
    const ctx = mask.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, mask.width, mask.height);
    ctx.globalCompositeOperation = "source-over";
    for (const op of opsRef.current) drawOpToMask(op);
  }, [drawOpToMask]);

  const commitOp = useCallback((op: MaskOp) => {
    opsRef.current.push(op);
    drawOpToMask(op);
    scanHasMask();
    setUndoCount(opsRef.current.length);
    drawView();
  }, [drawOpToMask, scanHasMask, drawView]);

  // Clear mask answers every press (2026-12-18 dead-click fix): the old
  // disabled button and silent empty-guard were the "unresponsive" control
  // the patrol recorded. An empty mask gets the hint; a painted mask is
  // cleared at once with a short confirmation. This control is never
  // disabled — the hint guides instead.
  const clearMask = useCallback(() => {
    if (phase !== "editing") return;
    if (!opsRef.current.length) {
      setStatus(CLEAR_EMPTY_NOTE);
      setStatusBad(false);
      return;
    }
    opsRef.current = [];
    replayMask();
    scanHasMask();
    setUndoCount(0);
    drawView();
    setStatus(CLEAR_DONE_NOTE);
    setStatusBad(false);
  }, [phase, replayMask, scanHasMask, drawView]);

  // Undo answers every press too (same dead-click family as Clear mask):
  // with no edits the press says so instead of dying silently.
  const undo = useCallback(() => {
    if (phase !== "editing") return;
    if (!opsRef.current.length) {
      setStatus(UNDO_EMPTY_NOTE);
      setStatusBad(false);
      return;
    }
    opsRef.current.pop();
    replayMask();
    scanHasMask();
    setUndoCount(opsRef.current.length);
    drawView();
  }, [phase, replayMask, scanHasMask, drawView]);

  // ---- pointer painting -------------------------------------------------

  const toImage = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const view = viewRef.current!;
    const rect = view.getBoundingClientRect();
    const scale = imgRef.current.w / (displayWRef.current || rect.width);
    return {
      x: Math.round((event.clientX - rect.left) * scale),
      y: Math.round((event.clientY - rect.top) * scale),
    };
  }, []);

  const brushWidthImage = useCallback(() => {
    const scale = displayWRef.current / (imgRef.current.w || 1);
    return Math.max(4, Math.round(brushDisplay / scale));
  }, [brushDisplay]);

  // Rect preview drawing, shared by the pointer handlers. The editor runs no
  // continuous redraw loop: repainting the base canvas every frame at full
  // photo size starves the main thread, and toolbar clicks land seconds late
  // or never (the stuck mode-toggle the release audit flagged).
  const drawRectPreview = useCallback(() => {
    const op = activeOpRef.current;
    const view = viewRef.current;
    if (!op || op.kind !== "rect" || !view) return;
    const ctx = view.getContext("2d");
    const scale = displayWRef.current / imgRef.current.w;
    if (!ctx || !scale) return;
    ctx.save();
    ctx.strokeStyle = "#f0b429";
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 2;
    ctx.strokeRect(Math.min(op.x0, op.x1) * scale, Math.min(op.y0, op.y1) * scale, Math.abs(op.x1 - op.x0) * scale, Math.abs(op.y1 - op.y0) * scale);
    ctx.restore();
  }, []);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    if (phase !== "editing") return;
    // the decode window: no pixels on the canvas yet — the press answers
    // with the reading note instead of stroking into nothing
    if (!imgRef.current.w) {
      setStatus(READING_NOTE);
      setStatusBad(false);
      return;
    }
    event.preventDefault();
    (event.target as HTMLCanvasElement).setPointerCapture(event.pointerId);
    const { x, y } = toImage(event);
    if (tool === "rect") {
      activeOpRef.current = { kind: "rect", x0: x, y0: y, x1: x, y1: y };
    } else {
      const op: MaskOp = {
        kind: "stroke",
        erase: tool === "eraser",
        w: brushWidthImage(),
        pts: [x, y],
      };
      activeOpRef.current = op;
      drawOpToMask(op);
      drawView();
    }
  }, [phase, tool, brushWidthImage, drawOpToMask, drawView, toImage]);

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>) => {
    const op = activeOpRef.current;
    if (!op || phase !== "editing") return;
    const { x, y } = toImage(event);
    if (op.kind === "stroke") {
      const last = op.pts.length - 2;
      const dx = x - op.pts[last];
      const dy = y - op.pts[last + 1];
      if (dx * dx + dy * dy < 9) return;
      op.pts.push(x, y);
      drawOpToMask(op);
      drawView();
    } else {
      op.x1 = x;
      op.y1 = y;
      drawView();
      drawRectPreview();
    }
  }, [phase, drawOpToMask, drawView, drawRectPreview, toImage]);

  const onPointerUp = useCallback(() => {
    const op = activeOpRef.current;
    activeOpRef.current = null;
    if (!op) return;
    if (op.kind === "rect" && (Math.abs(op.x1 - op.x0) < 2 || Math.abs(op.y1 - op.y0) < 2)) return;
    commitOp(op);
    if (op.kind === "rect") replayMask(); // clear the live preview redraw
  }, [commitOp, replayMask]);

  // The view is redrawn on demand (applyImage, commitOp, undo/clear, the
  // pointer handlers via drawRectPreview, and the resize listener) — there is
  // deliberately no per-frame redraw loop here.

  // ---- file loading -----------------------------------------------------

  // Drop the pending fine-result offer and stop a wait in flight: the flow
  // the wait belonged to has moved on (start over, fix more, a new photo).
  // Plain function on purpose: every value it closes over is a ref, a
  // stable setter or the stable resetEngine, so callbacks memoized before
  // this line keep using it safely.
  const discardFine = () => {
    fineRef.current = null;
    setRefineOffer(false);
    if (refiningRef.current) {
      refineCancelRef.current?.(new Error("refine_cancelled"));
      resetEngine();
    }
  };

  // Every failed run leaves through here: the catalogue reason lands in the
  // in-place failure card beside a one-click retry (the loaded photo and its
  // mask stay untouched), and the failure event carries the reason codes
  // through the analytics pipeline. Load-time refusals (format, size) pass
  // canRetry: false — there is no loaded input to re-run.
  const endRunFailure = useCallback(
    (
      reasonInput: CapabilityFailureReason | string,
      opts: { auto?: boolean; canRetry?: boolean; forceRetryable?: boolean } = {},
    ) => {
      const known = asFailureReason(reasonInput);
      const copy = FAILURE_COPY[known];
      const inputReady = opts.canRetry !== false;
      const retryable = opts.forceRetryable === true || copy.retryable;
      setFailure({
        reason: known,
        reasonKey: copy.reasonKey,
        retried: opts.auto === true,
        canRetry: inputReady && retryable,
      });
      setStatus(null);
      setStatusBad(true);
      setProgress(null);
      trackToolOutcome("erase-watermark", "failure", {
        reason: known,
        reasonKey: copy.reasonKey,
        retry: inputReady && retryable,
        is_auto_retry: opts.auto === true,
      });
    },
    [],
  );

  const applyImage = useCallback((bitmap: ImageBitmap | HTMLImageElement, name: string, bytes: number) => {
    // a new photo invalidates any fine-result wait from the previous one
    discardFine();
    ensureScratch();
    const naturalW = "width" in bitmap ? bitmap.width : 0;
    const naturalH = "height" in bitmap ? bitmap.height : 0;
    // The working copy is capped at load (P27): detection, the mask read and
    // the engine crop all run on this size, so a 40 MP photo cannot own the
    // run loop or push it past its bounds. Long edge ≤ WORKING_MAX pixels.
    // The export is not capped: compositeOutput paints the repaired pixels
    // back onto the pristine full-size copy, so the clean copy the visitor
    // downloads keeps the photo's original pixel dimensions.
    const long = Math.max(naturalW, naturalH);
    const cap = Math.min(WORKING_MAX, workingCap());
    const scale = long > cap ? cap / long : 1;
    const w = Math.max(1, Math.round(naturalW * scale));
    const h = Math.max(1, Math.round(naturalH * scale));
    imgRef.current = { w, h };
    naturalRef.current = { w: naturalW, h: naturalH };
    const base = baseRef.current!;
    base.width = w;
    base.height = h;
    base.getContext("2d")!.drawImage(bitmap as CanvasImageSource, 0, 0, naturalW, naturalH, 0, 0, w, h);
    // one full-resolution draw at load; untouched afterwards except by the
    // composite step
    const origFull = origFullRef.current!;
    origFull.width = naturalW;
    origFull.height = naturalH;
    origFull.getContext("2d")!.drawImage(bitmap as CanvasImageSource, 0, 0);
    const orig = origRef.current!;
    orig.width = w;
    orig.height = h;
    orig.getContext("2d")!.drawImage(bitmap as CanvasImageSource, 0, 0, naturalW, naturalH, 0, 0, w, h);
    const mask = maskRef.current!;
    mask.width = w;
    mask.height = h;
    mask.getContext("2d", { willReadFrequently: true })!.clearRect(0, 0, w, h);
    opsRef.current = [];
    setHasMask(false);
    setUndoCount(0);
    setFileInfo({ name, bytes });
    setPhase("editing");
    setStatus(null);
    setStatusBad(false);
    setEngineNote(false);
    setFailure(null);
    setReading(false);
    console.info(`[erase][timing] apply working=${w}x${h} full=${naturalW}x${naturalH}`);
    requestAnimationFrame(drawView);
  }, [ensureScratch, drawView]);

  const loadFile = useCallback((file: File): Promise<boolean> => {
    // The read runs as its own promise, held in readInFlightRef while in
    // flight: a primary press landing inside the decode window awaits it
    // and still runs the job (one primary), instead of dying in run's
    // not-ready guard — the 2026-12-24 patrol's dead click.
    const read = (async (): Promise<boolean> => {
      pendingFileRef.current = file;
      setReading(true);
      setStatus(READING_NOTE);
      setStatusBad(false);
      // The accept-side pre-check (dead-click change, lib/accept.ts) runs
      // before the decode: an empty or provably non-photo file lands in the
      // failure card at once — the only hard refusals — while every
      // merely-uncertain case (engine still warming, a large photo, HEIC at
      // the browser decoder's mercy) comes back as a hint the status line
      // carries into the read. Nothing here disables or blocks: the flow
      // stays the visitor's decision, per the site owner's rule.
      let precheck: AcceptPrecheck | null = null;
      try {
        precheck = await precheckAccept(file);
      } catch {
        precheck = null; // the guard itself failed — the decoder keeps the final word
      }
      if (pendingFileRef.current !== file) {
        return false; // superseded mid-precheck: the newer flow owns the surface
      }
      if (precheck?.verdict === "reject") {
        endRunFailure("unsupported-format", { canRetry: false });
        setReading(false);
        pendingFileRef.current = null;
        return false;
      }
      // GIF and SVG read as "image/*" but are not formats this tool repairs:
      // accept only what the export side writes
      const okType = /^image\/(png|jpeg|webp|bmp)$/i.test(file.type) || /\.(png|jpe?g|webp|bmp|heic|heif)$/i.test(file.name);
      if (!okType) {
        endRunFailure("unsupported-format", { canRetry: false });
        setReading(false);
        pendingFileRef.current = null;
        return false;
      }
      // a stale failure card from an earlier run must not sit beside the
      // fresh read
      setFailure(null);
      // enter the editing phase before the async decode so the editor and its
      // primary button exist the moment a file is chosen
      setPhase("editing");
      setStatus(precheck?.hint ? `${precheck.hint} ${READING_NOTE}` : READING_NOTE);
      try {
        const decodeStart = performance.now();
        // Decode with a deadline (P28: nothing in the loop may hang with
        // nothing to show). A photo above the hold budget is brought down
        // once, at decode, so the run still finishes and delivers a clean
        // copy — the export caption states the size actually delivered —
        // instead of refusing the file the visitor chose.
        let image = await withDeadline(createImageBitmap(file), DECODE_BOUND_MS);
        // superseded mid-decode (another pick, a sample, Start over): the
        // newer flow owns the surface now — abandon this read without
        // speaking over it
        if (pendingFileRef.current !== file) {
          image.close();
          return false;
        }
        if (image.width * image.height > MAX_PIXELS) {
          image.close();
          endRunFailure("too-large", { canRetry: false });
          setReading(false);
          setPhase("empty");
          pendingFileRef.current = null;
          return false;
        }
        if (image.width * image.height > HOLD_PIXELS) {
          const shrink = Math.sqrt(HOLD_PIXELS / (image.width * image.height));
          const smaller = await createImageBitmap(image, {
            resizeWidth: Math.max(1, Math.round(image.width * shrink)),
            resizeHeight: Math.max(1, Math.round(image.height * shrink)),
            resizeQuality: "medium",
          });
          image.close();
          image = smaller;
        }
        console.info(
          `[erase][timing] decode ${Math.round(performance.now() - decodeStart)}ms in=${image.width}x${image.height} ${file.size}B`,
        );
        applyImage(image, file.name, file.size);
        // suggest the mark right away; the visitor can paint over it or clear it
        const base = baseRef.current;
        const rect = base ? detectMark(base, imgRef.current.w, imgRef.current.h) : null;
        if (rect) commitOp({ kind: "rect", x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h });
        pendingFileRef.current = null;
        return true;
      } catch {
        endRunFailure("unsupported-format", { canRetry: false });
        setReading(false);
        setPhase("empty");
        pendingFileRef.current = null;
        return false;
      }
    })();
    readInFlightRef.current = read;
    void read.then(() => {
      if (readInFlightRef.current === read) readInFlightRef.current = null;
    });
    return read;
  }, [applyImage, commitOp, endRunFailure]);

  // Bounds of the painted mask — one bounded pass over the mask canvas.
  // Declared before the example loader so the preset-rect guard below can
  // verify a mask really landed on pixels.
  const maskBounds = useCallback((): Region | null => {
    const mask = maskRef.current;
    if (!mask || !imgRef.current.w) return null;
    const ctx = mask.getContext("2d", { willReadFrequently: true })!;
    const { w, h } = imgRef.current;
    const data = ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < w; x++) {
        if (data[row + x * 4 + 3] > 40) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }, []);

  const loadExample = useCallback((example: ToolExample) => {
    setStatus(null);
    setStatusBad(false);
    setResult(null);
    setFailure(null);
    cleanFileRef.current = null;
    setToggleOriginal(false);
    setProgress(null);
    const name = example.src.split("/").pop() ?? "sample.jpg";
    const paintSuggestedMask = () => {
      if (!example.mask) return;
      const { w, h } = imgRef.current;
      if (!w) return;
      commitOp({
        kind: "rect",
        x0: Math.round(example.mask.x * w),
        y0: Math.round(example.mask.y * h),
        x1: Math.round((example.mask.x + example.mask.w) * w),
        y1: Math.round((example.mask.y + example.mask.h) * h),
      });
      // The preset rect must actually cover pixels: rounding onto a small or
      // oddly-proportioned decode can empty it, and a run with an empty mask
      // hands back the untouched copy — the example would demonstrate
      // nothing. When the rect landed on nothing, let the detector suggest
      // the mark instead so the example always runs with a real mask.
      if (!maskBounds()) {
        const rect = baseRef.current ? detectMark(baseRef.current, w, h) : null;
        if (rect) {
          commitOp({ kind: "rect", x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h });
        }
      }
    };
    // fetch the sample so the editor shows its real byte size, then fall back
    // to the plain <img> decode if the fetch is refused
    void (async () => {
      try {
        const response = await fetch(example.src);
        if (!response.ok) throw new Error(`http ${response.status}`);
        const blob = await response.blob();
        // hosted: hand the sample to the shared host so the metadata mode
        // serves the same photo without a second pick
        if (onHostFile) {
          const file = new File([blob], name, { type: blob.type || "image/png" });
          lastFileRef.current = file;
          onHostFile(file);
        }
        applyImage(await createImageBitmap(blob), name, blob.size);
        paintSuggestedMask();
      } catch {
        const image = new Image();
        image.onload = () => {
          applyImage(image, name, 0);
          paintSuggestedMask();
        };
        image.onerror = () => {
          setStatus(t.errDecode);
          setStatusBad(true);
        };
        image.src = example.src;
      }
    })();
  }, [applyImage, commitOp, t, maskBounds, onHostFile]);

  const holdGuardRef = useRef(false);
  const holdPrevRef = useRef(false);

  // The home page's sample before/after hands its photo to this tool with a
  // window event (HomeSampleCompare.tsx): the same loadExample path the
  // sample chips use, so the sample loads identically from either entry.
  useEffect(() => {
    const onExternalSample = (event: Event) => {
      if (phase === "working") return;
      const src = (event as CustomEvent<{ src?: string }>).detail?.src;
      if (typeof src !== "string") return;
      const found = examples.find((example) => example.src === src) ?? examples[0];
      if (found) loadExample(found);
    };
    window.addEventListener("shipsite:erase-sample", onExternalSample);
    return () => window.removeEventListener("shipsite:erase-sample", onExternalSample);
  }, [examples, loadExample, phase]);

  // ---- auto-detect (honest heuristic, paints a suggestion only) ---------

  const autoDetect = useCallback(() => {
    const base = baseRef.current;
    if (phase !== "editing") return;
    // the decode window: the photo is still being read — answer the press
    // instead of dying silently; the load's own suggestion lands with it
    if (!base) {
      setStatus(READING_NOTE);
      setStatusBad(false);
      return;
    }
    setAutoDetecting(true);
    setStatus(null);
    setStatusBad(false);
    window.setTimeout(() => {
      try {
        const rect = detectMark(base, imgRef.current.w, imgRef.current.h);
        if (!rect) {
          setStatus(t.nothingMarked);
          setStatusBad(false);
        } else {
          commitOp({ kind: "rect", x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h });
        }
      } finally {
        setAutoDetecting(false);
      }
    }, 30);
  }, [phase, commitOp, t]);

  // ---- the run ----------------------------------------------------------

  // One bounded snapshot of a region, downscaled for a cheap pixel compare.
  // Declared before `run`: the memoized run callback's dependency array names
  // this, and a later declaration there was a block-scoped
  // use-before-declaration that failed the production type check.
  const snapshotRegion = useCallback((src: HTMLCanvasElement, r: Region, maxSide = 256) => {
    const scale = Math.min(1, maxSide / Math.max(r.w, r.h, 1));
    const c = document.createElement("canvas");
    c.width = Math.max(2, Math.round(r.w * scale));
    c.height = Math.max(2, Math.round(r.h * scale));
    c.getContext("2d")!.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
    return c;
  }, []);

  const expandRegion = useCallback((r: Region): Region => {
    const { w, h } = imgRef.current;
    const mx = Math.max(32, Math.round(r.w * 0.3));
    const my = Math.max(32, Math.round(r.h * 0.3));
    const x = Math.max(0, r.x - mx);
    const y = Math.max(0, r.y - my);
    return {
      x,
      y,
      w: Math.min(w, r.x + r.w + mx) - x,
      h: Math.min(h, r.y + r.h + my) - y,
    };
  }, []);

  // Nothing was marked: the photo is already clean - hand back the unchanged
  // copy through the same result surface instead of refusing the press.
  const finishUnchanged = useCallback(async () => {
    const base = baseRef.current;
    if (!base || !imgRef.current.w) return;
    const started = performance.now();
    const { w, h } = imgRef.current;
    const previewMax = Math.min(1280, w);
    const preview = document.createElement("canvas");
    preview.width = previewMax;
    preview.height = Math.round(previewMax * h / w);
    preview.getContext("2d")!.drawImage(base, 0, 0, w, h, 0, 0, preview.width, preview.height);
    const previewOrig = document.createElement("canvas");
    previewOrig.width = preview.width;
    previewOrig.height = preview.height;
    previewOrig.getContext("2d")!.drawImage(origRef.current!, 0, 0, w, h, 0, 0, preview.width, preview.height);
    const [cleanBlob, origBlob] = await Promise.all([
      new Promise<Blob>((resolve) => preview.toBlob((b) => resolve(b!), "image/png")),
      new Promise<Blob>((resolve) => previewOrig.toBlob((b) => resolve(b!), "image/png")),
    ]);
    // the hand-off copy for "Check it →": the finished clean pixels as a
    // real File, named like the download (`<photo>-clean.png`)
    cleanFileRef.current = new File(
      [cleanBlob],
      `${(fileInfo?.name ?? "photo").replace(/\.[^.]+$/, "")}-clean.png`,
      { type: "image/png" },
    );
    const seconds = Math.max(1, Math.round((performance.now() - started) / 1000));
    setResult({
      url: URL.createObjectURL(cleanBlob),
      originalUrl: URL.createObjectURL(origBlob),
      // the caption names the download's size: the full-resolution copy,
      // not the capped working grid the preview renders
      w: naturalRef.current.w || w,
      h: naturalRef.current.h || h,
      before: fileInfo?.bytes ?? 0,
      after: cleanBlob.size,
      seconds,
    });
    setToggleOriginal(false);
    setProgress(null);
    setStatus(t.resultUnchanged);
    setStatusBad(false);
    setPhase("done");
    trackTask("erase-watermark", "complete", { mode: "unchanged" });
    trackToolOutcome("erase-watermark", "result", {});
  }, [fileInfo, t]);

  // Tear the engine down so the next attempt starts from a fresh worker: a
  // poisoned runtime or wedged compute is never retried in place.
  const resetEngine = useCallback(() => {
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    for (const pending of runMapRef.current.values()) window.clearTimeout(pending.timer);
    runMapRef.current.clear();
    clearLoadWatch();
    readyRef.current = null;
    // a load a deadline just abandoned may still reject later (the stall
    // watch or a worker error): swallow it so it never surfaces as an
    // unhandled rejection in the visitor's console
    loadingRef.current?.catch(() => {});
    loadingRef.current = null;
    // a join parked on the shared warm-up must never adopt the engine this
    // reset just terminated; the next load rebuilds
    joinInFlightRef.current = false;
    adoptedPrewarmRef.current = false;
    rateRef.current = null;
    providerRef.current = null;
    setProvider(null);
  }, [clearLoadWatch]);

  // The bounded crop's engine tensors, kept as bytes: the base and mask are
  // still the original pixels when the budget fallback captures them, and
  // every later "continue" attempt rebuilds its Float32 tensors from these
  // (the posted tensors detach when they cross to the worker), so a
  // cancelled wait can be attempted again.
  const buildFineInput = useCallback((crop: Region): { input: Uint8Array; maskBytes: Uint8Array } => {
    const scratch = scratchARef.current!;
    scratch.width = S;
    scratch.height = S;
    const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
    ctx.clearRect(0, 0, S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(baseRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S);
    const px = ctx.getImageData(0, 0, S, S).data;
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(maskRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S);
    const mp = ctx.getImageData(0, 0, S, S).data;
    const input = new Uint8Array(S * S * 3);
    // Quality parameters: the fine pass rebuilds from the same low-threshold,
    // dilated mask the engine attempt sees (see buildModelMask).
    const maskBytes = buildModelMask(mp, S);
    for (let p = 0; p < S * S; p++) {
      input[p * 3] = px[p * 4];
      input[p * 3 + 1] = px[p * 4 + 1];
      input[p * 3 + 2] = px[p * 4 + 2];
    }
    return { input, maskBytes };
  }, []);

  // The in-page repair pass: rebuilds the same bounded crop the engine was
  // given, so a wedged or work-skipping engine still yields the real
  // processed image, with the same named stage progress and a bounded,
  // deterministic cost on every engine.
  const repairInPage = useCallback(async (crop: Region, onStep: (percent: number) => void): Promise<Float32Array> => {
    const scratch = scratchARef.current!;
    scratch.width = S;
    scratch.height = S;
    const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
    ctx.clearRect(0, 0, S, S);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(baseRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S);
    const px = ctx.getImageData(0, 0, S, S).data;
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(maskRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S);
    const mp = ctx.getImageData(0, 0, S, S).data;
    const rgb = new Float32Array(S * S * 3);
    // Quality parameters: the in-page repair fills the same low-threshold,
    // dilated mask the engine attempt sees, so both paths cover the mark's
    // fringe identically (see buildModelMask).
    const mask = buildModelMask(mp, S);
    for (let p = 0; p < S * S; p++) {
      rgb[p * 3] = px[p * 4];
      rgb[p * 3 + 1] = px[p * 4 + 1];
      rgb[p * 3 + 2] = px[p * 4 + 2];
    }
    const filled = await diffuseFill(rgb, mask, onStep);
    // diffuseFill works interleaved (p*3+c); the composite reads the engine's
    // planar CHW layout — hand it back the same layout so both paths
    // composite identically.
    const plane = S * S;
    const planar = new Float32Array(3 * plane);
    for (let p = 0; p < plane; p++) {
      planar[p] = filled[p * 3];
      planar[plane + p] = filled[p * 3 + 1];
      planar[2 * plane + p] = filled[p * 3 + 2];
    }
    return planar;
  }, []);

  const run = useCallback(async (opts: { manualRetry?: boolean; autoRetry?: boolean } = {}): Promise<void> => {
    if (!baseRef.current || !imgRef.current.w) {
      // A press inside the decode window (the editor mounts before the async
      // decode lands) used to die right here — the 2026-12-24 patrol's dead
      // click. The chosen photo's read is still in flight: answer the press,
      // wait that same read out, and finish the job the press asked for.
      const read = pendingFileRef.current ? readInFlightRef.current : null;
      if (!read) return;
      setStatus(READING_NOTE);
      setStatusBad(false);
      const loaded = await read;
      if (!loaded || !baseRef.current || !imgRef.current.w) return;
    }
    // An automatic retry continues the same logical run: no second start
    // event, so the funnel reads one outcome per tool start.
    if (!opts.autoRetry) trackTask("erase-watermark", "start");
    const manualRetry = opts.manualRetry === true;
    const autoRetry = opts.autoRetry === true;
    // Set when the delivered copy came from the on-device repair pass rather
    // than the engine: the result event then names what degraded the run.
    let degradedReason: CapabilityFailureReason | null = null;
    setFailure(null);
    let bounds = maskBounds();
    if (!bounds) {
      // the press asked for the removal, so try to find the mark first
      const base = baseRef.current;
      const rect = base ? detectMark(base, imgRef.current.w, imgRef.current.h) : null;
      if (rect) {
        commitOp({ kind: "rect", x0: rect.x, y0: rect.y, x1: rect.x + rect.w, y1: rect.y + rect.h });
        bounds = maskBounds();
      }
    }
    if (!bounds) {
      await finishUnchanged();
      return;
    }
    setPhase("working");
    setStatus(null);
    setStatusBad(false);
    // The panel is on screen from the first second: the engine attempt that
    // follows (a cold model load or one inference pass) reports no percent of
    // its own, and without this the first ~10 s had nothing on screen (P10).
    setProgress({ label: t.stagePrepare, percent: 3, stage: "prepare" });
    // the automatic retry's wait says so: the panel runs on, the quiet line
    // under the card names the retry while it works
    if (autoRetry) setStatus(t.failAutoRetryNote);
    const started = performance.now();
    if (elapsedTimerRef.current) window.clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = window.setInterval(() => {
      const sec = Math.round((performance.now() - started) / 1000);
      setProgress((prev) => {
        if (!prev) return prev;
        // The stages that report a real percent drive the bar as they
        // report it. The engine pass reports none of its own, so its stage
        // crawls 70→92 at this device's measured pace (the probe pass;
        // before one exists, a coarse core-count estimate) — a bar that
        // holds still reads as a stalled job, not a working one.
        const cores = navigator.hardwareConcurrency || 4;
        const passSec = probeMsRef.current != null
          ? (probeMsRef.current * 1.15) / 1000
          : cores <= 4 ? 45 : cores <= 8 ? 25 : 15;
        const crawl = Math.min(92, 70 + Math.round((Math.min(sec, passSec) / passSec) * 22));
        const percent = prev.stage === "repair"
          ? prev.percent == null ? crawl : Math.max(prev.percent, crawl)
          : prev.percent;
        let eta: number | null = null;
        if (prev.stage === "repair") {
          // time left is the pace itself: the crawl reaches the export
          // stage when the measured pass time is used up
          eta = percent != null && percent >= 92 ? null : Math.max(0, Math.round(passSec - sec));
        } else if (percent != null && percent > 4) {
          eta = Math.round((sec * (100 - percent)) / percent);
        } else {
          eta = Math.round(passSec * 1.15);
        }
        return {
          ...prev,
          percent,
          sub: eta != null ? `${fmt(t.workingElapsed, sec)} · ${fmt(t.eta, eta)}` : fmt(t.workingElapsed, sec),
        };
      });
    }, 1000);

    // Two hard bounds, armed once here and never re-armed by progress
    // events. Whichever fires makes the engine promise reject; the catch
    // below then finishes the run through the in-page repair pass, so the
    // loop always ends with a real, downloadable result (the 275.4 s silent
    // hang on a full-size photo; P25).
    let loadTimer: number | null = null;
    let totalTimer: number | null = null;
    // Throttle-proof deadlines: Chromium delays window timers in a hidden or
    // background tab (after five minutes hidden, callbacks run at most once
    // a minute), which is how a run could once outlive every bound with
    // nothing on screen (the ~275 s real-use hang). The same deadlines are
    // also armed in a dedicated worker (public/workers/watchdog.worker.js)
    // whose timers are not throttled; its "fire" message is never delayed.
    const watchdog = startWatchdog((id) => {
      if (id === "load") loadDeadline();
      else if (id === "total") totalDeadline();
    });
    const clearBounds = () => {
      if (loadTimer != null) window.clearTimeout(loadTimer);
      if (totalTimer != null) window.clearTimeout(totalTimer);
      loadTimer = null;
      totalTimer = null;
      watchdog?.postMessage({ type: "clear", id: "load" });
      watchdog?.postMessage({ type: "clear", id: "total" });
      watchdog?.terminate();
    };
    let loadDeadline = () => {};
    let totalDeadline = () => {};
    const loadBudget = new Promise<never>((_, reject) => {
      loadDeadline = () => reject(new Error("engine_load_budget"));
      loadTimer = window.setTimeout(loadDeadline, LOAD_BUDGET_MS);
      watchdog?.postMessage({ type: "arm", id: "load", ms: LOAD_BUDGET_MS });
    });
    const runTotal = new Promise<never>((_, reject) => {
      totalDeadline = () => reject(new Error("run_total_bound"));
      totalTimer = window.setTimeout(totalDeadline, RUN_TOTAL_MS);
      watchdog?.postMessage({ type: "arm", id: "total", ms: RUN_TOTAL_MS });
    });
    loadBudget.catch(() => {});
    runTotal.catch(() => {});

    // The run's last stretch: previews, the export blobs and the result
    // card. It is one helper so the hard-timeout fallback (the catch below)
    // can finish with the same real, downloadable result it replaces the
    // engine answer with (P27: a job past its budget resolves with the best
    // available result, never a spinner).
    const finishRun = async () => {
      // previews + export blobs
      const finishStart = performance.now();
      const base = baseRef.current!;
      const { w, h } = imgRef.current;
      const previewMax = Math.min(1280, w);
      const preview = document.createElement("canvas");
      preview.width = previewMax;
      preview.height = Math.round(previewMax * h / w);
      preview.getContext("2d")!.drawImage(base, 0, 0, w, h, 0, 0, preview.width, preview.height);
      const previewOrig = document.createElement("canvas");
      previewOrig.width = preview.width;
      previewOrig.height = preview.height;
      previewOrig.getContext("2d")!.drawImage(origRef.current!, 0, 0, w, h, 0, 0, preview.width, preview.height);
      const [cleanBlob, origBlob] = await Promise.all([
        new Promise<Blob>((resolve) => preview.toBlob((b) => resolve(b!), "image/png")),
        new Promise<Blob>((resolve) => previewOrig.toBlob((b) => resolve(b!), "image/png")),
      ]);
      // the hand-off copy for "Check it →": the finished clean pixels as a
      // real File, named like the download (`<photo>-clean.png`)
      cleanFileRef.current = new File(
        [cleanBlob],
        `${(fileInfo?.name ?? "photo").replace(/\.[^.]+$/, "")}-clean.png`,
        { type: "image/png" },
      );

      if (elapsedTimerRef.current) window.clearInterval(elapsedTimerRef.current);
      clearBounds();
      const seconds = Math.max(1, Math.round((performance.now() - started) / 1000));
      // consume the mask: the area is rebuilt; fresh edits paint on the result
      opsRef.current = [];
      const maskCtx = maskRef.current!.getContext("2d", { willReadFrequently: true })!;
      maskCtx.clearRect(0, 0, w, h);
      setHasMask(false);
      setUndoCount(0);
      // the done phase's own status (or the quiet provider line) takes over
      // here, so a working-phase press acknowledgement never leaks onto the
      // finished result
      setStatus(null);
      setProgress({ label: fmt(t.stageDone, seconds), percent: 100, stage: "done" });
      setResult({
        url: URL.createObjectURL(cleanBlob),
        originalUrl: URL.createObjectURL(origBlob),
        // the caption names the download's size: the full-resolution copy,
        // not the capped working grid the preview renders
        w: naturalRef.current.w || w,
        h: naturalRef.current.h || h,
        before: fileInfo?.bytes ?? 0,
        after: cleanBlob.size,
        seconds,
      });
      setToggleOriginal(false);
      setPhase("done");
      trackTask("erase-watermark", "complete");
      // The run's outcome event: every run that ends with a copy reports a
      // result, naming the fallback's reason when the engine pass failed and
      // the on-device repair delivered the pixels instead.
      trackToolOutcome("erase-watermark", "result", {
        ...(degradedReason
          ? { reason: degradedReason, reasonKey: FAILURE_COPY[degradedReason].reasonKey }
          : {}),
        retry: manualRetry,
        is_auto_retry: autoRetry,
      });
      drawView();
      console.info(`[erase][timing] previews+export ${Math.round(performance.now() - finishStart)}ms preview=${preview.width}x${preview.height}`);
    };

    try {
      setProgress({ label: t.stagePrepare, percent: 3, stage: "prepare" });
      const crop = expandRegion(bounds);
      // Name the stage that runs now and keep the probe-based ETA: the
      // engine pass itself reports no percent, so the bar holds where the
      // model load left it while the label and the ETA line stay honest.
      setProgress((current) => (current ? { ...current, label: t.stageInpaintOne } : current));

      // One bounded attempt: draw the marked crop stretched to S (image
      // 0..1 RGB planar CHW, mask 0/1) and hand the tensors to the worker. The buffers
      // are transferred (detached) on postMessage, so every attempt rebuilds
      // them from the untouched base and mask canvases.
      const runAttempt = async (): Promise<{ run: Promise<Float32Array>; input: Uint8Array; mask: Uint8Array }> => {
        const scratch = scratchARef.current!;
        scratch.width = S;
        scratch.height = S;
        const ctx = scratch.getContext("2d", { willReadFrequently: true })!;
        ctx.clearRect(0, 0, S, S);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(baseRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S);
        const px = ctx.getImageData(0, 0, S, S).data;
        const image = new Float32Array(3 * S * S);
        // The engine's image tensor is planar CHW (1,3,S,S): channel c lives
        // at c*S*S. Packing interleaved pixels into it (the old p*3 layout)
        // fed the model scrambled channels, and reading the planar answer
        // back interleaved drew the striped, ghosted patch the committed
        // sample used to ship with.
        const plane = S * S;
        for (let p = 0; p < plane; p++) {
          image[p] = px[p * 4] / 255; // R plane
          image[plane + p] = px[p * 4 + 1] / 255; // G plane
          image[2 * plane + p] = px[p * 4 + 2] / 255; // B plane
        }
        ctx.clearRect(0, 0, S, S);
        ctx.drawImage(maskRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, S, S);
        const mp = ctx.getImageData(0, 0, S, S).data;
        // Quality parameters: low binarize plus a small context ring (see
        // buildModelMask) so the engine rebuilds the mark's fringe too,
        // not just its painted core.
        const maskTensor = Float32Array.from(buildModelMask(mp, S));
        // kept copies for the skip check and the in-page repair pass (the
        // tensors themselves are detached when they cross to the worker)
        const inputKept = new Uint8Array(S * S * 3);
        const maskKept = new Uint8Array(S * S);
        for (let p = 0; p < S * S; p++) {
          inputKept[p * 3] = px[p * 4];
          inputKept[p * 3 + 1] = px[p * 4 + 1];
          inputKept[p * 3 + 2] = px[p * 4 + 2];
          maskKept[p] = maskTensor[p] ? 1 : 0;
        }

        // The load runs under the run's own budget: a trickle that keeps the
        // stall watch alive cannot own the run (the 275 s hang).
        await Promise.race([loadModel(), loadBudget, runTotal]);
        const jobId = ++jobIdRef.current;
        // floor at 70 but never below where the bar already is: a retry
        // attempt must not jump the bar backwards
        setProgress((current) => {
          const kept = current?.percent != null ? Math.max(current.percent, 70) : 70;
          return { label: (1 > 1 ? fmt(t.stageInpaint, 1, 1) : t.stageInpaintOne), percent: Math.min(kept, 92), stage: "repair" };
        });
        const worker = ensureWorker();
        return {
          run: new Promise<Float32Array>((resolve, reject) => {
          // A run that never answers must not hang the loop (the 278 s
          // real-use failure): the watchdog rejects, the caller rebuilds the
          // engine and retries once.
          const timer = window.setTimeout(() => {
            runMapRef.current.delete(jobId);
            reject(new Error("inpaint_stalled"));
          }, INPAINT_STALL_MS);
          runMapRef.current.set(jobId, { resolve, reject, timer });
          // The quality hint rides with the job: a worker engine that knows
          // the higher-effort pass (the inpaint worker's quality parameter)
          // takes it; an engine without it ignores the extra field and runs
          // exactly as before.
          worker.postMessage({ type: "run", jobId, size: S, image, mask: maskTensor, quality: "high" }, [image.buffer, maskTensor.buffer]);
          }),
          input: inputKept,
          mask: maskKept,
        };
      };

      // One bounded engine attempt answers a healthy warm engine. A wedged
      // engine (the full-size Chromium hang) must not hang the loop, and an
      // answer that skipped the work (the implausibly fast WebKit finish)
      // must not pass as a rebuild: both fall through to the in-page repair
      // pass, which rebuilds the same bounded crop with the same named stage
      // progress and completes deterministically in both engines.
      let output: Float32Array | null = null;
      try {
        const attemptStart = performance.now();
        const attempt = await runAttempt();
        output = await Promise.race([boundedAttempt(attempt.run, engineBoundMs()), runTotal]);
        console.info(`[erase][timing] engine pass ${Math.round(performance.now() - attemptStart)}ms`);
        if (output && skippedWork(output, attempt.input, attempt.mask)) {
          console.warn("[erase] engine answered without rebuilding the masked area; repairing in-page");
          setEngineNote(true);
          degradedReason = "provider-error";
          output = null;
        } else if (output) {
          setEngineNote(false);
        }
      } catch (attemptError) {
        console.error("[erase] engine attempt failed; rebuilding the engine and repairing in-page:", attemptError);
        setEngineNote(true);
        degradedReason = "provider-error";
        resetEngine();
      }
      if (!output) {
        setProgress((prev) => (prev ? { ...prev, percent: prev.percent != null ? Math.max(prev.percent, 66) : 66, stage: "repair" } : prev));
        const repairStart = performance.now();
        output = await repairInPage(crop, (percent) =>
          setProgress((current) => (current ? { ...current, percent: Math.min(94, percent) } : current)));
        console.info(`[erase][timing] in-page repair ${Math.round(performance.now() - repairStart)}ms`);
      }

      setProgress({ label: t.stageExport, percent: 96, stage: "finish" });
      const preSnap = snapshotRegion(baseRef.current!, bounds);
      const compositeStart = performance.now();
      compositeOutput(output, crop);
      console.info(`[erase][timing] composite ${Math.round(performance.now() - compositeStart)}ms`);
      if (!maskedRegionChanged(preSnap, bounds)) {
        // The marked area did not actually change: never a success caption
        // over an untouched photo. The reason and the retry read in place —
        // the mask stays painted, so the retry reuses the same edit.
        clearBounds();
        if (elapsedTimerRef.current) window.clearInterval(elapsedTimerRef.current);
        endRunFailure("invalid-input", { auto: autoRetry, forceRetryable: true });
        setPhase("editing");
        drawView();
        return;
      }
      await finishRun();
    } catch (error) {
      if (elapsedTimerRef.current) window.clearInterval(elapsedTimerRef.current);
      console.error("[erase] run failed:", error);
      // A job that outlives its budget still ends with the best available
      // result (P27): the engine is stopped and the bounded in-page repair —
      // which needs no model — rebuilds the marked area, and the run ends
      // with a real download plus one clear line on what happened and what
      // would make the sharper engine result possible.
      const timedOutMsg =
        error instanceof Error && (error.message === "run_total_bound" || error.message === "engine_load_budget")
          ? error.message
          : null;
      const savedBounds = timedOutMsg ? maskBounds() : null;
      if (timedOutMsg && savedBounds) {
        try {
          resetEngine();
          const crop = expandRegion(savedBounds);
          setProgress((current) => {
            const kept = current?.percent != null ? Math.max(current.percent, 66) : 66;
            return { label: t.stageInpaintOne, percent: kept, stage: "repair" };
          });
          // Capture — while base and mask still hold the original pixels —
          // what "continue waiting for the fine result" will need later: the
          // bounded crop's tensors as bytes (rebuilt per attempt, so a
          // cancelled wait can be attempted again) and the working-size mask
          // the fine composite feathers with (finishRun clears the live
          // mask canvas).
          const fineInput = buildFineInput(crop);
          const maskSnap = snapshotRegion(
            maskRef.current!,
            { x: 0, y: 0, w: imgRef.current.w, h: imgRef.current.h },
            Math.max(imgRef.current.w, imgRef.current.h),
          );
          // the delivered quick copy came from the repair pass after the
          // budget ran out: the result event names the budget as the cause
          degradedReason = timedOutMsg === "engine_load_budget" ? "model-load" : "timeout";
          const output = await repairInPage(crop, (percent) =>
            setProgress((current) => (current ? { ...current, percent: Math.min(94, percent) } : current)),
          );
          setProgress({ label: t.stageExport, percent: 96, stage: "finish" });
          const preSnap = snapshotRegion(baseRef.current!, savedBounds);
          compositeOutput(output, crop);
          if (!maskedRegionChanged(preSnap, savedBounds)) {
            clearBounds();
            endRunFailure("invalid-input", { auto: autoRetry, forceRetryable: true });
            setPhase("editing");
            drawView();
            return;
          }
          await finishRun();
          setStatus(timedOutMsg === "engine_load_budget" ? t.budgetModel : t.budgetSlow);
          setStatusBad(true);
          // The quick copy is on screen and downloadable; keep everything
          // the fine engine needs and surface the opt-in wait.
          fineRef.current = { crop, input: fineInput.input, maskBytes: fineInput.maskBytes, maskSnap };
          setRefineOffer(true);
          return;
        } catch (repairError) {
          console.error("[erase] budget fallback repair failed:", repairError);
        }
      }
      clearBounds();
      // The run ends here without a result — never silently: the in-place
      // card names the catalogue reason and keeps the retry one press away
      // over the input still on screen. A transient failure (timeout,
      // network, provider) first retries itself once on the same input.
      const reason: CapabilityFailureReason = timedOutMsg ? "timeout" : classifyFailure(error);
      if (!autoRetry && TRANSIENT_FAILURE_REASONS.includes(reason)) {
        setPhase("editing");
        setProgress(null);
        return run({ autoRetry: true });
      }
      setPhase("editing");
      endRunFailure(reason, { auto: autoRetry });
    }
  }, [maskBounds, commitOp, finishUnchanged, expandRegion, loadModel, ensureWorker, resetEngine, repairInPage, buildFineInput, snapshotRegion, endRunFailure, t, fileInfo, drawView]);

  // The failure card's one-click retry: the same photo and mask, one press,
  // no re-upload. The press is visitor-initiated, so it counts a start.
  const retryRun = useCallback(() => {
    setFailure(null);
    setStatus(null);
    setStatusBad(false);
    void run({ manualRetry: true });
  }, [run]);

  // the one primary, in every phase: no photo yet -> open the picker; a photo
  // still decoding -> finish loading it; editing -> run the eraser
  // maskSource: the mask the feather reads. Defaults to the live mask
  // canvas; the fine-result pass hands over the snapshot captured at the
  // budget fallback, because the live canvas is cleared by then.
  const compositeOutput = useCallback((output: Float32Array, crop: Region, maskSource?: HTMLCanvasElement) => {
    const out = scratchBRef.current!;
    out.width = S;
    out.height = S;
    const octx = out.getContext("2d")!;
    const id = octx.createImageData(S, S);
    // The answer is planar CHW (1,3,S,S) 0..255 RGB — read it channel-major.
    // Both paths that produce it (the engine pass and the in-page repair
    // pass) return that layout; reading it interleaved drew the striped,
    // displaced patch.
    const plane = S * S;
    for (let p = 0; p < plane; p++) {
      id.data[p * 4] = Math.max(0, Math.min(255, output[p]));
      id.data[p * 4 + 1] = Math.max(0, Math.min(255, output[plane + p]));
      id.data[p * 4 + 2] = Math.max(0, Math.min(255, output[2 * plane + p]));
      id.data[p * 4 + 3] = 255;
    }
    octx.putImageData(id, 0, 0);

    // The repaired crop composites back at the photo's own resolution: the
    // patch is built at the marked region's native scale, painted into the
    // pristine full-size copy (what the visitor downloads) and scaled onto
    // the capped working copy (the on-screen grid). So the export keeps the
    // original pixel dimensions while the bounded working copy keeps the run
    // inside its budget (P27 + the original-resolution export promise).
    const nat = naturalRef.current;
    const iw = imgRef.current.w || nat.w;
    const ih = imgRef.current.h || nat.h;
    const fx = iw ? nat.w / iw : 1;
    const fy = ih ? nat.h / ih : 1;
    const fullX = Math.max(0, Math.round(crop.x * fx));
    const fullY = Math.max(0, Math.round(crop.y * fy));
    const fullW = Math.max(1, Math.min(nat.w - fullX, Math.round(crop.w * fx)));
    const fullH = Math.max(1, Math.min(nat.h - fullY, Math.round(crop.h * fy)));
    // patch canvas: original crop underneath, patched pixels feathered on top
    const patch = document.createElement("canvas");
    patch.width = fullW;
    patch.height = fullH;
    const pctx = patch.getContext("2d")!;
    pctx.drawImage(origFullRef.current!, fullX, fullY, fullW, fullH, 0, 0, fullW, fullH);
    const layer = document.createElement("canvas");
    layer.width = fullW;
    layer.height = fullH;
    const lctx = layer.getContext("2d")!;
    lctx.imageSmoothingEnabled = true;
    lctx.imageSmoothingQuality = "high";
    lctx.drawImage(out, 0, 0, S, S, 0, 0, fullW, fullH);
    // The feather (the blurred mask that feathers the patched pixels into
    // the photo) is computed at a bounded resolution. The blur is a
    // per-pixel filter: at the crop's native size it ran for minutes on
    // software-rendered canvases (the full-size hang). A feather blurred at
    // this capped size and scaled back up is the same soft edge and costs
    // milliseconds.
    const featherMax = 512;
    const featherScale = Math.min(1, featherMax / Math.max(fullW, fullH));
    const fw = Math.max(1, Math.round(fullW * featherScale));
    const fh = Math.max(1, Math.round(fullH * featherScale));
    const feather = document.createElement("canvas");
    feather.width = fw;
    feather.height = fh;
    const fctx = feather.getContext("2d")!;
    // quality retune: a slightly wider blend hides the patch seam on
    // textured ground without softening the rebuilt interior
    fctx.filter = `blur(${Math.max(1, Math.round(fw / 140))}px)`;
    fctx.drawImage(maskSource ?? maskRef.current!, crop.x, crop.y, crop.w, crop.h, 0, 0, fw, fh);
    fctx.filter = "none";
    lctx.globalCompositeOperation = "destination-in";
    lctx.drawImage(feather, 0, 0, fw, fh, 0, 0, fullW, fullH);
    pctx.drawImage(layer, 0, 0);
    baseRef.current!.getContext("2d")!.drawImage(patch, crop.x, crop.y, crop.w, crop.h);
    origFullRef.current!.getContext("2d")!.drawImage(patch, fullX, fullY);
  }, []);

  // The honest-success gate: the repair must actually move the pixels the
  // mask covers. Compares the marked area before and after the composite
  // (bounded 256 px snapshots, weighted by the mask's own alpha) — an engine
  // answer that left the mark in place surfaces as an error with a retry,
  // never as a success caption over an untouched photo.
  const maskedRegionChanged = useCallback((pre: HTMLCanvasElement, region: Region): boolean => {
    const post = snapshotRegion(baseRef.current!, region);
    const a = pre.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, pre.width, pre.height).data;
    const b = post.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, post.width, post.height).data;
    const m = snapshotRegion(maskRef.current!, region);
    const md = m.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, m.width, m.height).data;
    let sum = 0;
    let count = 0;
    let moved = 0;
    const pixels = m.width * m.height;
    for (let i = 0; i < pixels; i++) {
      if (md[i * 4 + 3] < 128) continue;
      const d = Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]);
      sum += d;
      count++;
      if (d > 30) moved++;
    }
    if (!count) return false;
    const mean = sum / count / 3;
    const share = moved / count;
    console.info(`[erase][timing] masked-region delta mean=${mean.toFixed(2)} moved=${(share * 100).toFixed(1)}%`);
    return mean > 2 || share > 0.05;
  }, [snapshotRegion]);

  // Stop waiting: the fine engine is torn down (its in-flight pass dies
  // with the worker) and the quick result stays exactly as delivered —
  // preview, downloads and the offer to try the fine pass again.
  const cancelRefine = useCallback(() => {
    if (!refiningRef.current) return;
    refineCancelRef.current?.(new Error("refine_cancelled"));
    resetEngine();
  }, [resetEngine]);

  // The fine result replaces the quick one in place: same result card, new
  // pixels, new download target — previews, the hand-off file and the meta
  // line are rebuilt by the same finish path the quick copy used.
  const finishFine = useCallback(async (startedAt: number) => {
    const base = baseRef.current!;
    const { w, h } = imgRef.current;
    const previewMax = Math.min(1280, w);
    const preview = document.createElement("canvas");
    preview.width = previewMax;
    preview.height = Math.round(previewMax * h / w);
    preview.getContext("2d")!.drawImage(base, 0, 0, w, h, 0, 0, preview.width, preview.height);
    const previewOrig = document.createElement("canvas");
    previewOrig.width = preview.width;
    previewOrig.height = preview.height;
    previewOrig.getContext("2d")!.drawImage(origRef.current!, 0, 0, w, h, 0, 0, preview.width, preview.height);
    const [cleanBlob, origBlob] = await Promise.all([
      new Promise<Blob>((resolve) => preview.toBlob((b) => resolve(b!), "image/png")),
      new Promise<Blob>((resolve) => previewOrig.toBlob((b) => resolve(b!), "image/png")),
    ]);
    cleanFileRef.current = new File(
      [cleanBlob],
      `${(fileInfo?.name ?? "photo").replace(/\.[^.]+$/, "")}-clean.png`,
      { type: "image/png" },
    );
    const seconds = Math.max(1, Math.round((performance.now() - startedAt) / 1000));
    const previous = result;
    setResult({
      url: URL.createObjectURL(cleanBlob),
      originalUrl: URL.createObjectURL(origBlob),
      w: naturalRef.current.w || w,
      h: naturalRef.current.h || h,
      before: fileInfo?.bytes ?? 0,
      after: cleanBlob.size,
      seconds,
    });
    // the replaced quick copy's URLs are revoked late — after the swap has
    // committed — so the visible preview never re-requests a dead URL
    if (previous) {
      window.setTimeout(() => {
        try {
          URL.revokeObjectURL(previous.url);
          URL.revokeObjectURL(previous.originalUrl);
        } catch {
          /* nothing to clean up */
        }
      }, 30_000);
    }
    setToggleOriginal(false);
    setEngineNote(false);
    setProgress(null);
    setStatus(REFINE_DONE_NOTE);
    setStatusBad(false);
    setRefineProgress(null);
    setRefining(false);
    setRefineOffer(false);
    fineRef.current = null;
    drawView();
    trackTask("erase-watermark", "complete", { mode: "refined" });
  }, [fileInfo, result, drawView]);

  // The fine continuation: rebuild the engine over the SAME bounded crop
  // the budget fallback captured, with the wait's progress bound to the
  // engine's real steps (model bytes → session → inference) — never a fake
  // crawl. The quick result stays on screen and downloadable throughout;
  // cancelling keeps it, and only a proven fine answer (the masked pixels
  // really moved) replaces preview and download.
  const startRefine = useCallback(async () => {
    const fine = fineRef.current;
    if (!fine || refiningRef.current || phase !== "done") return;
    refiningRef.current = true;
    refineActiveRef.current = true;
    setRefineOffer(false);
    setRefining(true);
    setStatus(null);
    setStatusBad(false);
    setRefineProgress({ step: 1, steps: REFINE_STEPS, label: REFINE_STEP_LOAD, percent: null, elapsed: 0 });
    const startedAt = performance.now();
    // Cancellation is a rejecting promise every await races against, so a
    // cancel breaks the wait at once wherever it is parked.
    const cancelled = new Promise<never>((_, reject) => {
      refineCancelRef.current = reject;
    });
    cancelled.catch(() => {});
    const elapsedTimer = window.setInterval(() => {
      const sec = Math.round((performance.now() - startedAt) / 1000);
      setRefineProgress((prev) => (prev ? { ...prev, elapsed: sec } : prev));
    }, 1000);
    try {
      // Fresh engine: the budget path tore the wedged one down. A slow model
      // load stays bounded; the worker's load messages drive step 1's real
      // byte percent, its load-stage message moves the counter to step 2.
      resetEngine();
      await Promise.race([withDeadline(loadModel(), LOAD_BUDGET_MS), cancelled]);
      if (fineRef.current !== fine) throw new Error("refine_cancelled");
      // The inference pass is the fine engine's last real step; its line is
      // bound to the step counter — no invented percent exists to show.
      setRefineProgress((prev) => (prev ? { ...prev, step: 3, label: REFINE_STEP_INFER, percent: null } : prev));
      const plane = S * S;
      const image = new Float32Array(3 * plane);
      for (let p = 0; p < plane; p++) {
        image[p] = fine.input[p * 3] / 255;
        image[plane + p] = fine.input[p * 3 + 1] / 255;
        image[2 * plane + p] = fine.input[p * 3 + 2] / 255;
      }
      const maskTensor = new Float32Array(plane);
      for (let p = 0; p < plane; p++) maskTensor[p] = fine.maskBytes[p] ? 1 : 0;
      const worker = ensureWorker();
      const jobId = ++jobIdRef.current;
      const runPromise = new Promise<Float32Array>((resolve, reject) => {
        // A longer silence bound than the in-run attempt's 45 s: this pass
        // was explicitly waited for. Past it the quick result simply stays.
        const timer = window.setTimeout(() => {
          runMapRef.current.delete(jobId);
          reject(new Error("inpaint_stalled"));
        }, REFINE_STALL_MS);
        runMapRef.current.set(jobId, { resolve, reject, timer });
        // Same quality hint as the in-run attempt: engines that know the
        // worker's quality parameter take it, others ignore the field.
        worker.postMessage({ type: "run", jobId, size: S, image, mask: maskTensor, quality: "high" }, [image.buffer, maskTensor.buffer]);
      });
      const output = await Promise.race([runPromise, cancelled]);
      if (fineRef.current !== fine) throw new Error("refine_cancelled");
      if (skippedWork(output, fine.input, fine.maskBytes)) throw new Error("fine_skipped_work");
      if (!fineOutputMoved(output, fine.input, fine.maskBytes)) throw new Error("fine_no_change");
      compositeOutput(output, fine.crop, fine.maskSnap);
      await finishFine(startedAt);
    } catch (error) {
      const aborted = error instanceof Error && error.message === "refine_cancelled";
      for (const pending of runMapRef.current.values()) window.clearTimeout(pending.timer);
      runMapRef.current.clear();
      resetEngine();
      setRefineProgress(null);
      setRefining(false);
      // the flow moved on (start over, fix more, a new photo): its state is
      // already reset — leave it alone
      if (fineRef.current !== fine) return;
      if (aborted) {
        setStatus(REFINE_CANCELLED_NOTE);
        setStatusBad(false);
        setRefineOffer(true);
      } else {
        console.error("[erase] fine continuation failed:", error);
        setStatus(REFINE_FAILED_NOTE);
        setStatusBad(true);
        setRefineOffer(true);
      }
    } finally {
      refiningRef.current = false;
      refineActiveRef.current = false;
      refineCancelRef.current = null;
      window.clearInterval(elapsedTimer);
    }
  }, [phase, resetEngine, loadModel, ensureWorker, compositeOutput, finishFine]);

  // ---- exports / compare / reset ----------------------------------------

  const exportBlob = useCallback(async (type: "image/png" | "image/jpeg") => {
    // the download is the pristine full-resolution copy with the repaired
    // pixels composited in — the photo's own dimensions, not the capped
    // working grid the editor draws on
    const base = origFullRef.current ?? baseRef.current;
    if (!base || !result) return;
    // A full-resolution PNG encode of a large photo is real work: bound it
    // (P28) and fall back to JPEG at the same resolution if the PNG encode
    // does not finish inside its budget, so the download always lands.
    const encode = (imageType: "image/png" | "image/jpeg") =>
      new Promise<Blob>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("encode_bound")), EXPORT_BOUND_MS);
        base.toBlob(
          (b) => {
            window.clearTimeout(timer);
            if (b) resolve(b);
            else reject(new Error("encode_failed"));
          },
          imageType,
          imageType === "image/jpeg" ? 0.92 : undefined,
        );
      });
    let blob: Blob;
    try {
      blob = await encode(type);
    } catch (encodeError) {
      if (type !== "image/png") {
        console.error("[erase] export encode failed:", encodeError);
        setStatus(t.errExport);
        setStatusBad(true);
        return;
      }
      console.warn("[erase] PNG encode overran its budget; delivering JPEG at the same resolution");
      try {
        blob = await encode("image/jpeg");
      } catch {
        setStatus(t.errExport);
        setStatusBad(true);
        return;
      }
    }
    const name = (fileInfo?.name ?? "photo").replace(/\.[^.]+$/, "");
    // The one guarded download path (lib/safe-download.ts): the anchor's
    // target is always a verified blob: object URL, never a computed
    // location write.
    downloadBlob(blob, `${name}-clean.${type === "image/png" ? "png" : "jpg"}`);
    trackTask("erase-watermark", "export", { type });
  }, [result, fileInfo, t]);

  const fixMore = useCallback(() => {
    // the editor re-enters on the repaired pixels: any fine-result wait
    // captured against the pre-repair crop is stale now
    discardFine();
    setResult((prev) => prev); // keep the result for now; the canvas already holds the clean copy
    setPhase("editing");
    setProgress(null);
    setStatus(null);
    setStatusBad(false);
    setEngineNote(false);
    requestAnimationFrame(drawView);
  }, [drawView]);

  const startOver = useCallback(() => {
    discardFine();
    ensureScratch();
    const orig = origRef.current!;
    const base = baseRef.current!;
    base.getContext("2d")!.clearRect(0, 0, base.width, base.height);
    base.getContext("2d")!.drawImage(orig, 0, 0);
    const mask = maskRef.current!;
    mask.getContext("2d", { willReadFrequently: true })!.clearRect(0, 0, mask.width, mask.height);
    opsRef.current = [];
    setHasMask(false);
    setUndoCount(0);
    setResult(null);
    cleanFileRef.current = null;
    setToggleOriginal(false);
    setProgress(null);
    setFileInfo(null);
    setPhase("empty");
    setStartOverArmed(false);
    // the reset confirms itself (2026-12-18): the wipe is never silent
    setStatus(START_OVER_DONE_NOTE);
    setStatusBad(false);
    setEngineNote(false);
    setFailure(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    pendingFileRef.current = null;
    setReading(false);
    // hosted: the host owns the shared file, so Start over empties the other
    // mode's pane and brings the shared dropzone back
    lastFileRef.current = null;
    onHostClear?.();
  }, [ensureScratch, onHostClear]);

  const startRun = useCallback(() => {
    if (phase === "empty") {
      // hosted: the shared dropzone owns the one picker
      if (hosted && onPickShared) {
        onPickShared();
        return;
      }
      setPickerOpen(true);
      fileInputRef.current?.click();
      return;
    }
    if (phase === "working") {
      // Every press answers (2026-12-19 dead-click patrol): a press during
      // the run neither starts a second job nor dies silently — the status
      // line acknowledges it and points at the live progress panel. The
      // button itself is never disabled; the one run continues to its
      // result.
      setStatus(WORKING_PRESS_NOTE);
      setStatusBad(false);
      return;
    }
    if (phase === "done") {
      // Start over never wipes silently (2026-12-18): with genuinely nothing
      // to reset the press just says so; otherwise the first press arms —
      // the primary relabels to "Tap Start over again" and lights its border
      // — and the second press inside the arm window performs the reset. The
      // primary stays clickable throughout: no disabling, no dialog.
      if (!fileInfo && !result && !opsRef.current.length) {
        setStartOverArmed(false);
        setStatus(START_OVER_NOTHING_NOTE);
        setStatusBad(false);
        return;
      }
      if (!startOverArmed) {
        setStartOverArmed(true);
        return;
      }
      setStartOverArmed(false);
      startOver();
      return;
    }
    void run();
  }, [phase, startOverArmed, startOver, run, hosted, onPickShared, fileInfo, result]);

  // the empty-phase box is a <label> for the file input at the bottom of the
  // card: one native picker path serves a click anywhere in the box and the
  // primary button alike
  const pickerId = useId();

  // resize keeps the display canvas fitted
  useEffect(() => {
    const onResize = () => drawView();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [drawView]);

  // hosted: adopt the file the host's shared picker (or the other mode's
  // pane) handed in; skip when this pane loaded it itself. A cleared host
  // file resets this pane too, so Start over empties both modes at once.
  useEffect(() => {
    if (!hosted) return;
    if (!hostFile) {
      if (lastFileRef.current) {
        lastFileRef.current = null;
        startOver();
      }
      return;
    }
    if (hostFile.file === lastFileRef.current) return;
    // a "Check it →" hand-off is aimed at the metadata pane only: this pane
    // keeps its own loaded photo and its finished run
    if (hostFile.autoRun) return;
    lastFileRef.current = hostFile.file;
    void loadFile(hostFile.file);
  }, [hosted, hostFile, loadFile, startOver]);

  const showOriginal = toggleOriginal && phase === "done";
  const primaryLabel = phase === "empty" ? t.choosePhoto : phase === "working" ? t.primaryWorking : phase === "done" ? (startOverArmed ? START_OVER_ARMED_LABEL : t.startOver) : hasMask ? t.startReady : t.startNotReady;
  // The armed Start over reads through the label alone; the no-mark editing
  // primary is never dimmed (2026-12-18): its label guides and the press
  // still acts (detect or hand back the unchanged copy) — every actionable
  // primary stays at full strength. Only a running job subdues it, and that
  // is the honest processing state.
  const dimPrimary = phase === "working";
  // The failed run's in-place card: the reason copy mapped from the
  // catalogue's reasonKey, and the one-click retry when the input is still
  // loaded. It renders inside the loop — under the primary in the editor,
  // under the dropzone before any input exists — never as a silent stop.
  const failureCard = failure ? (
    <div className="failure-card" role="alert" data-tool-error="true" translate="no" data-failure-reason={failure.reason}>
      <p className="failure-title">{t.failTitle}</p>
      <p className="failure-reason">
        {failure.retried ? t.failAutoRetried : null}
        {failureCopy(failure.reason, t)}
      </p>
      {failure.canRetry && (
        <div className="failure-actions">
          <button type="button" translate="no" className="btn-outline" data-tool-retry="true" onClick={retryRun}>
            {t.retryRun}
          </button>
        </div>
      )}
    </div>
  ) : null;

  // The primary button and the privacy note sit inside the dropzone, where
  // the visitor decides to hand over a photo — one bounded card, one picker.
  return (
    <>
      <div
        hidden={!active}
        translate="no"
        id={panelId}
        role={panelId ? "tabpanel" : undefined}
        aria-labelledby={tabId}
        className={hosted ? "tool-surface" : "toolcard"}
        data-capability="erase-watermark"
        data-operation="device-inpaint"
        data-state={phase === "done" ? "success" : statusBad ? "error" : phase}
        data-tool="erase-watermark"
        data-variant-preset={variantPreset}
      >
      {/* hosted too: the empty state's dropzone (the primary button inside
          the dashed box) is the erase pane's own entry, so the pane QA and
          the visitor see IS the tool — inputs, start button and samples in
          one bounded surface. The box is the input's label, so a click
          anywhere else in it opens the same picker; a click on this
          interactive descendant stays the button's own, and startRun opens
          that one input. */}
      {phase === "empty" && (
        <div className="empty-wrap">
          <label
            htmlFor={pickerId}
            translate="no"
            className={"dropzone" + (dragOver ? " dragover" : "")}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (!file) return;
              // hosted: the host owns the shared file (the other mode follows)
              if (onHostFile) {
                lastFileRef.current = file;
                onHostFile(file);
              }
              void loadFile(file);
            }}
          >
            {/* the primary button leads the box: the heading and format note
                follow — the empty state is one bounded card (capabilities.ts
                "empty" = "the dropzone with the Choose a photo button and the
                format note"). The box is the input's label, so a click
                anywhere else in it opens the same picker; a click on this
                interactive descendant stays the button's own (a label never
                forwards clicks from interactive children), and startRun opens
                that one input. */}
            <button
              type="button"
              translate="no"
              className="btn-primary primary"
              data-tool-primary
              onClick={startRun}
            >
              {primaryLabel}
            </button>
            <h2>{t.dropHere}</h2>
            <p>{t.dropNote}</p>
            <p className="privacy-note">{t.privacyLine}</p>
            {pickerOpen ? (
              <p className="picker-hint" role="status">{t.pickerOpenHint}</p>
            ) : null}
            <svg className="mask" viewBox="0 0 56 26" aria-hidden="true">
              <path d="M4 21 C14 8 24 6 30 10 C36 14 44 12 52 6" fill="none" stroke="#f0b429" strokeWidth="5" strokeLinecap="round" />
            </svg>
          </label>
          {failureCard}
        </div>
      )}

      {phase !== "empty" && (
        <div className="editor">
          <div className="file-strip">
            <span className="file-name">{fileInfo?.name}</span>
            {fileInfo && fileInfo.bytes > 0 && <span className="file-bytes">{bytesShort(fileInfo.bytes)}</span>}
            {/* done phase: the primary ("Start over") already restarts the
                flow, so the duplicate photo switcher folds away — one action
                per destination keeps the loop inside its control budget */}
            {phase !== "done" && (
              <button type="button" translate="no" className="linklike" onClick={hosted && onPickShared ? onPickShared : () => fileInputRef.current?.click()}>{t.changePhoto}</button>
            )}
          </div>
          {/* the primary leads the loop in every phase: inputs, start, then
              the result with its controls and the downloads last */}
          <div className="actions capability-actions tool-actions">
            <button
              type="button"
              translate="no"
              className={(phase === "done" ? "btn-outline" : "btn-primary") + " primary" + (dimPrimary ? " waiting" : "")}
              data-tool-primary
              data-confirm-pending={phase === "done" && startOverArmed ? "true" : undefined}
              onClick={startRun}
            >
              {primaryLabel}
            </button>
          </div>
          {/* the decode window's busy chip (dead-click change): a spinner and
              the reading note directly under the primary, so the wait reads
              as moving work — the canvas and every control stay live */}
          {reading && (
            <p className="busy-note" role="status" aria-live="polite" translate="no">
              <span className="busy-dot" aria-hidden="true" />
              {READING_NOTE}
            </p>
          )}
          {failureCard}
          {/* editing keeps the mask canvas; working hides it — the progress
              panel takes its place directly under the start button, inside
              the first screen's fold (route-1 progress-feedback: the wait
              must be visible without scrolling) */}
          {phase === "editing" && (
          <div className="canvas-wrap">
            <canvas
              ref={viewRef}
              translate="no"
              role="img"
              aria-label={`${t.toolTitle} — ${fileInfo?.name ?? ""}`}
              className={"tool-canvas" + (phase === "editing" ? " painting" : "")}
              style={{ touchAction: "none", cursor: phase === "editing" ? "crosshair" : "default" }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
            />
          </div>
          )}
          {phase === "editing" && (
            <>
              <p className="mask-hint">
                {t.maskHint}
                <button type="button" translate="no" className="linklike" onClick={autoDetect} disabled={autoDetecting}>
                  {autoDetecting ? t.autoDetectWorking : t.autoDetect}
                </button>
              </p>
              <div className="toolbar" role="toolbar" aria-label={t.toolTitle}>
                {/* one tool of three is a radio choice, not a toggle: as
                    aria-pressed buttons, clicking the already-active tool
                    read as a toggle stuck on true. Radios are honest — the
                    active tool stays checked — and carry the state in
                    aria-checked. */}
                <div className="seg-group" role="radiogroup" aria-label={t.toolTitle}>
                  <button type="button" translate="no" role="radio" aria-checked={tool === "brush"} className={"seg" + (tool === "brush" ? " on" : "")} onClick={() => setTool("brush")}>{t.segBrush}</button>
                  <button type="button" translate="no" role="radio" aria-checked={tool === "rect"} className={"seg" + (tool === "rect" ? " on" : "")} onClick={() => setTool("rect")}>{t.segRect}</button>
                  <button type="button" translate="no" role="radio" aria-checked={tool === "eraser"} className={"seg" + (tool === "eraser" ? " on" : "")} onClick={() => setTool("eraser")}>{t.segErase}</button>
                </div>
                <span className="size">
                  <label htmlFor="brush-size" translate="no">{t.sizeLabel}</label>
                  <input
                    id="brush-size"
                    translate="no"
                    type="range"
                    min={8}
                    max={120}
                    value={brushDisplay}
                    onChange={(e) => setBrushDisplay(Number(e.target.value))}
                  />
                  <output>{brushDisplay}</output>
                </span>
                {/* Undo and Clear mask are never disabled (2026-12-18 patrol:
                    the disabled grey state on an empty mask was the recorded
                    dead click) — an empty press answers with a status hint,
                    a real press clears and confirms. */}
                <button type="button" translate="no" className="seg" onClick={undo}>{t.undo}</button>
                <button type="button" translate="no" className="seg" onClick={clearMask}>{t.clearMask}</button>
              </div>
            </>
          )}
          {phase === "working" && (
            <div className="progress" role="status" aria-live="polite" translate="no">
              <p className="label">
                {progress ? progress.label : "Working on your photo…"}
                {progress?.sub && <span className="sub"> — {progress.sub}</span>}
              </p>
              {/* the run's four stages, finished ones ticked: the wait reads
                  as moving work even while the bar crawls (the running step
                  is already in the label above, so this list is aria-hidden) */}
              <ol className="steps" aria-hidden="true">
                {[t.stepRead, t.stepModel, t.stepRepair, t.stepSave].map((name, i) => {
                  const active = progress ? STAGE_STEP[progress.stage] : 0;
                  const cls = i < active ? " done" : i === active ? " on" : "";
                  return (
                    <li key={name} className={"step" + cls}>
                      <span className="tick" aria-hidden="true">{i < active ? "✓" : i === active ? "●" : ""}</span>
                      {name}
                    </li>
                  );
                })}
              </ol>
              <div className="bar-row">
                <span className="pct">{progress?.percent == null ? "…" : `${Math.round(progress.percent)}%`}</span>
                <div
                className="bar"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress?.percent ?? undefined}
                aria-valuetext={progress == null ? "Working on your photo…" : progress.percent == null ? `${progress.label}${progress.sub ? ` — ${progress.sub}` : ""}` : undefined}
              >
                <i style={progress?.percent != null ? { width: `${progress.percent}%` } : { width: "72%" }} className={progress?.percent == null ? "ind" : ""} />
              </div>
              </div>
            </div>
          )}
          {phase === "done" && result && (
            <div className="result loop-result" data-tool-output>
              <figure className="after loop-figure">
                <CompareSlider
                  beforeSrc={result.originalUrl}
                  afterSrc={result.url}
                  beforeLabel={t.beforeLabel}
                  afterLabel={t.compareCleanLabel}
                  beforeAlt={t.beforeLabel}
                  afterAlt={t.afterLabel}
                  sliderLabel={t.compareSliderHint}
                  forceBefore={showOriginal}
                />
                <figcaption>{fmt(t.resultTitle, result.w, result.h)} · {showOriginal ? t.compareShowOriginal : t.compareShowClean}</figcaption>
              </figure>
              <div className="loop-rail">
                {/* the compare control keeps ONE accessible name in both
                    states: the label used to swap ("Show original" becoming
                    "Show clean copy"), and the harness that re-locates the
                    control by its name after the click found nothing and
                    read the toggle as stuck. The state itself lives on
                    aria-pressed, the caption and the image. */}
                <p className="compare-row">
                  <button
                    type="button"
                    translate="no"
                    className="linklike"
                    aria-pressed={toggleOriginal}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      holdGuardRef.current = true;
                      holdPrevRef.current = toggleOriginal;
                      setToggleOriginal(true);
                    }}
                    onPointerUp={() => {
                      if (holdGuardRef.current) setToggleOriginal(holdPrevRef.current);
                    }}
                    onPointerLeave={() => {
                      if (holdGuardRef.current) {
                        holdGuardRef.current = false;
                        setToggleOriginal(holdPrevRef.current);
                      }
                    }}
                    onPointerCancel={() => {
                      if (holdGuardRef.current) {
                        holdGuardRef.current = false;
                        setToggleOriginal(holdPrevRef.current);
                      }
                    }}
                    onClick={() => {
                      // Press-and-hold peeks at the original (pointerdown above);
                      // the click that ends the press then lands as a plain
                      // toggle, so every full click — pointer or keyboard
                      // (Enter/Space) — leaves aria-pressed flipped from where
                      // the press started.
                      holdGuardRef.current = false;
                      setToggleOriginal((v) => !v);
                    }}
                  >
                    {t.compareOriginal}
                  </button>
                </p>
                <div className="meta-strip">
                  <span className="meta">{fmt(t.resultMeta, bytesShort(result.before), bytesShort(result.after))}</span>
                  <span className="meta ok">{t.metadataCleared}</span>
                  <span className="meta">{fmt(t.stageDone, result.seconds)}</span>
                  {engineNote && <span className="meta">{t.engineFallback}</span>}
                </div>
                <details className="more-options" translate="no">
                  <summary translate="no">{MORE_OPTIONS}</summary>
                  <div className="more-body">
                    <button type="button" translate="no" className="linklike" onClick={fixMore}>{t.fixMore}</button>
                    <p className="cloud-line">
                      <span>{t.cloudRefineLine}</span> <a href="/pricing/" translate="no">{t.cloudRefineCta}</a>
                    </p>
                  </div>
                </details>
                <div className="actions download-row">
                  <button type="button" translate="no" className="btn-primary" data-tool-download="png" onClick={() => void exportBlob("image/png")}>{t.download}</button>
                  <button type="button" translate="no" className="btn-quiet" data-tool-download="jpg" onClick={() => void exportBlob("image/jpeg")}>{t.exportJpg}</button>
                </div>
              </div>
              {/* the budget fallback's opt-in fine wait: the quick copy above
                  stays previewable and downloadable the whole time; the wait
                  binds its line to the fine engine's real step counter and
                  can be cancelled, keeping the quick copy */}
              {(refineOffer || refining) && (
                <div className="refine-strip" data-refine-state={refining ? "waiting" : "offer"} role="status" aria-live="polite" translate="no">
                  {refining ? (
                    <>
                      <p className="refine-note">
                        {refineProgress
                          ? `${refineProgress.label} · step ${refineProgress.step}/${refineProgress.steps}` +
                            (refineProgress.percent != null ? ` · ${Math.round(refineProgress.percent)}%` : "") +
                            ` · ${refineProgress.elapsed}s`
                          : REFINE_STEP_INFER}
                      </p>
                      <div className="refine-bar" aria-hidden="true">
                        <i
                          className={refineProgress?.percent != null ? "" : "ind"}
                          style={
                            refineProgress?.percent != null
                              ? { width: `${Math.min(100, Math.max(4, refineProgress.percent))}%` }
                              : undefined
                          }
                        />
                      </div>
                      <div className="refine-actions">
                        <button type="button" translate="no" className="btn-quiet" onClick={cancelRefine}>{REFINE_CANCEL_LABEL}</button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="refine-note">{REFINE_OFFER_NOTE}</p>
                      <div className="refine-actions">
                        <button type="button" translate="no" className="btn-outline" onClick={() => void startRefine()}>{REFINE_BUTTON_LABEL}</button>
                      </div>
                    </>
                  )}
                </div>
              )}
              {metadataHref && (
                <p className="cleared-note">
                  {t.clearedNote}{" "}
                  <a
                    href={metadataHref}
                    translate="no"
                    onClick={(e) => {
                      // P26: the clean copy rides in the visitor's browser
                      // (IndexedDB, lib/handoff.ts) to the metadata page,
                      // which runs the report on it at once. A plain left
                      // click only; any modified click keeps the browser's
                      // own behaviour (new tab, saved link).
                      const clean = cleanFileRef.current;
                      if (!clean) return;
                      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                      e.preventDefault();
                      stashMetadataHandoff(clean)
                        .catch(() => {})
                        .then(() => window.location.assign(metadataHref));
                    }}
                  >
                    {t.clearedLink}
                  </a>
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* the empty phase's primary button moved inside the dropzone above;
          the "or drop a photo here" line died with this row — the dashed box
          itself is the drop affordance, so nothing answers it here */}

      {/* the example row stays present, enabled and clickable after a run:
          pressing a sample restarts the flow with that sample */}
      {examples.length > 0 && phase !== "working" && (
        <div className="examples">
          <span>{t.examplesLine}</span>
          {examples.map((example) => (
            <button
              key={example.src}
              type="button"
              translate="no"
              className="thumb"
              data-shipsite-example={example.src}
              onClick={() => loadExample(example)}
              title={example.alt}
            >
              <img src={example.src} alt={example.alt} />
            </button>
          ))}
          <span className="example-credit" data-shipsite-example-credit>
            {t.examplesCredit}
          </span>
        </div>
      )}

      <p translate="no" className={"status" + (statusBad ? " bad" : "")} role="status" aria-live="polite" data-tool-error={statusBad || undefined} data-tool-output={statusBad || undefined}>
        {status ?? (provider === "webgpu" ? t.providerWebgpu : provider === "wasm" ? t.providerWasm : "")}
      </p>

      <input
        ref={fileInputRef}
        id={pickerId}
        translate="no"
        className="sr-file" aria-label={t.dropzoneLabel}
        type="file"
        accept={ACCEPT}
        data-tool-input="source"
        onChange={(e) => {
          const file = e.target.files?.[0];
          setPickerOpen(false);
          if (!file) return;
          // hosted: the host owns the shared file (the other mode follows)
          if (onHostFile) {
            lastFileRef.current = file;
            onHostFile(file);
          }
          void loadFile(file);
        }}
      />
      </div>
    </>
  );
}

// ---- engine fallback -------------------------------------------------------
// The masked run must complete in every engine. One attempt is hard-bounded;
// a wedged engine rejects instead of hanging, and an answer whose masked
// pixels barely moved is treated as skipped work. Both fall through to the
// in-page repair pass.

function boundedAttempt<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("engine_attempt_bound")), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function skippedWork(output: Float32Array, input: Uint8Array, mask: Uint8Array): boolean {
  let masked = 0;
  let changed = 0;
  // `output` is the engine's planar CHW answer (channel c at c*pixels);
  // `input` is the interleaved kept copy of the crop (p*3+c).
  const pixels = mask.length;
  for (let p = 0; p < pixels; p++) {
    if (!mask[p]) continue;
    masked++;
    const q = p * 3;
    if (
      Math.abs(output[p] - input[q]) > 10 ||
      Math.abs(output[pixels + p] - input[q + 1]) > 10 ||
      Math.abs(output[2 * pixels + p] - input[q + 2]) > 10
    ) {
      changed++;
    }
  }
  return masked > 0 && changed / masked < 0.01;
}

// ---- mask quality parameters (call side of the erase-quality fix) --------
// What the model sees decides what it rebuilds. The old mask build
// binarized at the alpha midpoint (127) and fed the model a mask a hair
// smaller than the mark: the anti-aliased fringe a brush stroke — and the
// crop's own downscale — leaves around the mark failed the threshold, the
// engine kept those pixels, and a faint halo of the mark survived the run.
// The restored parameters binarize low and grow the covered area by a small
// context ring, so the rebuild at the mark's edge is informed by clean
// surroundings instead of mark-tinged ones.
const MASK_ALPHA_MIN = 8; // any painted pixel joins the mask
const MASK_DILATE_PX = 3; // context ring grown around the mask, in the model grid

// Binarize an S×S crop's alpha channel (ImageData bytes, pixel p's alpha at
// p*4+3) into the model's 0/1 mask and dilate it by MASK_DILATE_PX. The
// dilation is separable — a horizontal run, then a vertical one — linear
// bounded work on the 512 grid, deterministic on every engine.
function buildModelMask(alpha: Uint8ClampedArray, size: number): Uint8Array {
  const pixels = size * size;
  const mask = new Uint8Array(pixels);
  for (let p = 0; p < pixels; p++) mask[p] = alpha[p * 4 + 3] > MASK_ALPHA_MIN ? 1 : 0;
  if (MASK_DILATE_PX > 0 && size > 0) dilateMask(mask, size, MASK_DILATE_PX);
  return mask;
}

function dilateMask(mask: Uint8Array, size: number, radius: number): void {
  const wide = new Uint8Array(mask.length);
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      let on = 0;
      const lo = Math.max(0, x - radius);
      const hi = Math.min(size - 1, x + radius);
      for (let xx = lo; xx <= hi; xx++) {
        if (mask[row + xx]) {
          on = 1;
          break;
        }
      }
      wide[row + x] = on;
    }
  }
  for (let y = 0; y < size; y++) {
    const lo = Math.max(0, y - radius);
    const hi = Math.min(size - 1, y + radius);
    for (let x = 0; x < size; x++) {
      let on = 0;
      for (let yy = lo; yy <= hi; yy++) {
        if (wide[yy * size + x]) {
          on = 1;
          break;
        }
      }
      mask[y * size + x] = on;
    }
  }
}

// The fine answer must really move the masked pixels before it may replace
// the delivered quick copy: mean absolute channel delta over the masked
// pixels — the same honesty gate the in-run composite applies to its canvas
// (maskedRegionChanged), evaluated directly on the tensors so the real
// canvases are only touched once the answer has proven itself.
function fineOutputMoved(output: Float32Array, input: Uint8Array, mask: Uint8Array): boolean {
  let masked = 0;
  let sum = 0;
  let moved = 0;
  const pixels = mask.length;
  for (let p = 0; p < pixels; p++) {
    if (!mask[p]) continue;
    masked++;
    const q = p * 3;
    const d =
      Math.abs(output[p] - input[q]) +
      Math.abs(output[pixels + p] - input[q + 1]) +
      Math.abs(output[2 * pixels + p] - input[q + 2]);
    sum += d;
    if (d > 30) moved++;
  }
  if (!masked) return false;
  const mean = sum / masked / 3;
  const share = moved / masked;
  console.info(`[erase][timing] fine masked delta mean=${mean.toFixed(2)} moved=${(share * 100).toFixed(1)}%`);
  return mean > 2 || share > 0.05;
}

type FillLevel = { size: number; rgb: Float32Array; mask: Uint8Array };

function downLevel(source: FillLevel, size: number): FillLevel {
  const k = source.size / size;
  const rgb = new Float32Array(size * size * 3);
  const mask = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      let r = 0;
      let g = 0;
      let b = 0;
      let any = 0;
      let n = 0;
      for (let dy = 0; dy < k; dy++) {
        for (let dx = 0; dx < k; dx++) {
          const q = (y * k + dy) * source.size + (x * k + dx);
          r += source.rgb[q * 3];
          g += source.rgb[q * 3 + 1];
          b += source.rgb[q * 3 + 2];
          any += source.mask[q];
          n++;
        }
      }
      rgb[p * 3] = r / n;
      rgb[p * 3 + 1] = g / n;
      rgb[p * 3 + 2] = b / n;
      mask[p] = any ? 1 : 0;
    }
  }
  return { size, rgb, mask };
}

function upsampleMasked(coarse: FillLevel, fine: FillLevel): void {
  const scale = coarse.size / fine.size;
  for (let y = 0; y < fine.size; y++) {
    for (let x = 0; x < fine.size; x++) {
      const p = y * fine.size + x;
      if (!fine.mask[p]) continue;
      const cx = Math.min(coarse.size - 1, Math.round(x * scale));
      const cy = Math.min(coarse.size - 1, Math.round(y * scale));
      const q = cy * coarse.size + cx;
      fine.rgb[p * 3] = coarse.rgb[q * 3];
      fine.rgb[p * 3 + 1] = coarse.rgb[q * 3 + 1];
      fine.rgb[p * 3 + 2] = coarse.rgb[q * 3 + 2];
    }
  }
}

async function diffuseLevel(level: FillLevel, iterations: number, onIteration: () => void): Promise<void> {
  const { size, rgb, mask } = level;
  for (let it = 0; it < iterations; it++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const p = y * size + x;
        if (!mask[p]) continue;
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          let n = 0;
          if (x > 0) {
            sum += rgb[(p - 1) * 3 + c];
            n++;
          }
          if (x < size - 1) {
            sum += rgb[(p + 1) * 3 + c];
            n++;
          }
          if (y > 0) {
            sum += rgb[(p - size) * 3 + c];
            n++;
          }
          if (y < size - 1) {
            sum += rgb[(p + size) * 3 + c];
            n++;
          }
          if (n) rgb[p * 3 + c] = sum / n;
        }
      }
    }
    onIteration();
    // yield between passes so stage progress stays live during the repair
    // Yield between passes so stage progress stays live during the repair —
    // but not with window timers: a hidden tab throttles setTimeout to once
    // a minute, which would stall this pass for hours. A MessageChannel turn
    // is a macrotask Chromium never throttles.
    if (it % 4 === 3) {
      await new Promise<void>((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          channel.port2.close();
          resolve();
        };
        channel.port2.postMessage(null);
      });
    }
  }
}

// Coarse-to-fine diffusion fill of the masked crop (Gauss-Seidel averaging,
// coarse levels seeded from the level above, the coarsest seeded with the
// unmasked mean): deterministic, bounded, and identical on every engine.
// The filled result is written back into the 512 grid the crop was drawn
// into, finished with a short full-resolution smoothing pass and a grain
// pass sampled from the mask's boundary ring, so the returned pixels
// visibly differ from the input on every legal masked input (P25: the
// fallback completes the job visibly; the error state stays reserved for
// genuinely unusable input).
const FILL_BASE_ITERATIONS = 16; // quality retune: the extra full-resolution passes smooth the fill's banding

async function diffuseFill(rgb: Float32Array, mask: Uint8Array, onStep: (percent: number) => void): Promise<Float32Array> {
  const sizes = [256, 128, 64, 32];
  const iterations = [24, 48, 72, 112]; // quality retune: denser passes, still a bounded deterministic fill
  const base: FillLevel = { size: 512, rgb, mask };
  const levels: FillLevel[] = [];
  let level: FillLevel = base;
  for (const size of sizes) {
    level = downLevel(level, size);
    levels.push(level);
  }
  const seed = levels[levels.length - 1];
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let sn = 0;
  for (let p = 0; p < seed.size * seed.size; p++) {
    if (seed.mask[p]) continue;
    sr += seed.rgb[p * 3];
    sg += seed.rgb[p * 3 + 1];
    sb += seed.rgb[p * 3 + 2];
    sn++;
  }
  if (sn) {
    for (let p = 0; p < seed.size * seed.size; p++) {
      if (!seed.mask[p]) continue;
      seed.rgb[p * 3] = sr / sn;
      seed.rgb[p * 3 + 1] = sg / sn;
      seed.rgb[p * 3 + 2] = sb / sn;
    }
  }
  const totalIterations = iterations.reduce((total, count) => total + count, 0) + FILL_BASE_ITERATIONS;
  let doneIterations = 0;
  const onIteration = () => {
    doneIterations++;
    onStep(66 + Math.min(29, Math.round((doneIterations / totalIterations) * 29)));
  };
  for (let i = levels.length - 1; i >= 0; i--) {
    if (i < levels.length - 1) upsampleMasked(levels[i + 1], levels[i]);
    await diffuseLevel(levels[i], iterations[i], onIteration);
  }
  // Write the filled levels back into the grid the composite actually reads.
  // The coarse-to-fine pass above fills down to 256 only; without this
  // write-back the returned 512 grid still held the crop's original masked
  // pixels, the composite repainted the mark, and every engine-failure run
  // ended in "the marked area came back unchanged" (the WebKit real-use
  // failures at 4-5 s).
  upsampleMasked(levels[0], base);
  await diffuseLevel(base, FILL_BASE_ITERATIONS, onIteration);
  applyBoundaryGrain(base);
  return rgb;
}

// Deterministic grain sampled from the mask's boundary ring: the amplitude
// is the ring's own high-frequency energy, so a textured surrounding fills
// with matching texture (the patch never reads as a flat sticker) while a
// flat surrounding stays flat. Pure function of (x, y) — identical on every
// engine and every run.
function applyBoundaryGrain(level: FillLevel): void {
  const { size, rgb, mask } = level;
  let amp = 0;
  let ring = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const p = y * size + x;
      if (mask[p]) continue;
      if (!(mask[p - 1] || mask[p + 1] || mask[p - size] || mask[p + size])) continue;
      const mean = (rgb[(p - 1) * 3] + rgb[(p + 1) * 3] + rgb[(p - size) * 3] + rgb[(p + size) * 3]) / 4;
      amp += Math.abs(rgb[p * 3] - mean) + Math.abs(rgb[p * 3 + 1] - mean) + Math.abs(rgb[p * 3 + 2] - mean);
      ring++;
    }
  }
  if (!ring) return;
  const a = Math.min(12, (amp / ring / 3) * 0.9);
  if (a < 0.35) return;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = y * size + x;
      if (!mask[p]) continue;
      let h = (x * 73856093) ^ (y * 19349663);
      h = (h ^ (h >>> 13)) * 1274126177;
      const n1 = (((h >>> 16) & 1023) / 1023) * 2 - 1;
      const n2 = (((h >>> 6) & 1023) / 1023) * 2 - 1;
      rgb[p * 3] += a * n1;
      rgb[p * 3 + 1] += a * n2;
      rgb[p * 3 + 2] += a * (n1 * 0.5 + n2 * 0.5);
    }
  }
}

// ---- watermark suggestion (heuristic, paints a mask the visitor can edit) --
// A stamp-style mark reads as a small, sharp, low-saturation text block that
// out-contrasts its surrounding ring and sits near the photo's border. The
// detector downsamples to a 640px probe, builds integral images of gradient,
// stroke (edge) and colour-outlier pixels, and scores every square window on
// contrast ratio against its ring, stroke share, colour-outlier share and
// border bias. The winning window must clear a threshold calibrated on this
// site's own samples: the desk photo's date stamp scores ~2.6, a busy photo
// without a mark stays below ~2.35, and anything under the threshold reports
// "nothing marked" honestly instead of painting the subject. The window is
// then grown over the connected stroke pixels (re-collecting in the box
// dilated 60% each pass until the percentile box is stable), so the mask
// covers the whole text line — the desk sample's best window spans only the
// "'24" tail, and two growth passes bring "06 12" inside without leaking
// into the scene.

const DETECT_SCORE_MIN = 2.42;

function detectMark(base: HTMLCanvasElement, imgW: number, imgH: number): Region | null {
  const W = 640;
  const H = Math.max(96, Math.round((W * imgH) / imgW));
  const probe = document.createElement("canvas");
  probe.width = W;
  probe.height = H;
  const ctx = probe.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(base, 0, 0, imgW, imgH, 0, 0, W, H);
  const d = ctx.getImageData(0, 0, W, H).data;
  const n = W * H;
  const luma = new Float32Array(n);
  const sat = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sat[i] = mx === 0 ? 0 : ((mx - mn) / mx) * 255;
  }
  const grad = new Float32Array(n);
  let gradSum = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      grad[i] = Math.abs(luma[i + 1] - luma[i - 1]) + Math.abs(luma[i + W] - luma[i - W]);
      gradSum += grad[i];
    }
  }
  const gradMean = gradSum / n;
  const stTh = Math.max(18, gradMean * 2.4);
  const satSample: number[] = [];
  for (let i = 0; i < n; i += 7) satSample.push(sat[i]);
  satSample.sort((a, b) => a - b);
  const medSat = satSample.length ? satSample[satSample.length >> 1] : 0;
  const satHiTh = Math.max(85, medSat * 2.1);
  const stroke = new Uint8Array(n);
  const satHi = new Uint8Array(n);
  let satHiCount = 0;
  for (let i = 0; i < n; i++) {
    if (grad[i] > stTh) stroke[i] = 1;
    if (sat[i] > satHiTh) { satHi[i] = 1; satHiCount++; }
  }
  const iw = W + 1;
  const iGrad = new Float64Array(iw * (H + 1));
  const iStr = new Float64Array(iw * (H + 1));
  const iSHi = new Float64Array(iw * (H + 1));
  for (let y = 0; y < H; y++) {
    let rg = 0, rs = 0, rh = 0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      rg += grad[i]; rs += stroke[i]; rh += satHi[i];
      iGrad[(y + 1) * iw + x + 1] = iGrad[y * iw + x + 1] + rg;
      iStr[(y + 1) * iw + x + 1] = iStr[y * iw + x + 1] + rs;
      iSHi[(y + 1) * iw + x + 1] = iSHi[y * iw + x + 1] + rh;
    }
  }
  const rect = (ii: Float64Array, x0: number, y0: number, x1: number, y1: number) =>
    ii[(y1 + 1) * iw + (x1 + 1)] - ii[y0 * iw + (x1 + 1)] - ii[(y1 + 1) * iw + x0] + ii[y0 * iw + x0];
  const gSatShare = satHiCount / n;
  const minDim = Math.min(W, H);
  let best: { score: number; x: number; y: number; size: number } | null = null;
  for (const size0 of [44, 64, 92, 132, 188]) {
    const s = Math.min(Math.max(size0, 28), minDim);
    const step = Math.max(4, Math.round(s / 4));
    for (let y = 0; y + s <= H; y += step) {
      for (let x = 0; x + s <= W; x += step) {
        const x1 = x + s - 1, y1 = y + s - 1, area = s * s;
        const inGrad = rect(iGrad, x, y, x1, y1) / area;
        const inStroke = rect(iStr, x, y, x1, y1) / area;
        const inSatHi = rect(iSHi, x, y, x1, y1) / area;
        const pad = Math.round(s * 0.35);
        const rx0 = Math.max(0, x - pad), ry0 = Math.max(0, y - pad);
        const rx1 = Math.min(W - 1, x1 + pad), ry1 = Math.min(H - 1, y1 + pad);
        const ringArea = (rx1 - rx0 + 1) * (ry1 - ry0 + 1) - area;
        if (ringArea <= area * 0.3) continue;
        const ringGrad = (rect(iGrad, rx0, ry0, rx1, ry1) - inGrad * area) / ringArea;
        const ringStroke = (rect(iStr, rx0, ry0, rx1, ry1) - inStroke * area) / ringArea;
        const ratio = inGrad / Math.max(4, ringGrad);
        if (ratio < 1.3 || inStroke < 0.15) continue;
        if (ringStroke > inStroke * 0.75) continue;
        const band = inStroke <= 0.5 ? 1 : Math.max(0.25, 1 - (inStroke - 0.5));
        const colorRatio = (inSatHi + 0.02) / (gSatShare + 0.02);
        const colorTerm = Math.min(1.4, Math.log(colorRatio));
        const cx = x + s / 2, cy = y + s / 2;
        const bd = Math.min(cx, W - 1 - cx, cy, H - 1 - cy) / (minDim / 2);
        const score = Math.log(ratio) + colorTerm + (band - 1) * 0.7 + (1 - bd) * 1.0 + (1 - s / 250) * 0.5;
        if (!best || score > best.score) best = { score, x, y, size: s };
      }
    }
  }
  if (!best || best.score < DETECT_SCORE_MIN) return null;

  // Grow the window into the whole mark: collect the stroke pixels inside the
  // search zone, take their 5–95 percentile box, then widen the zone by 60% of
  // the box each pass until the box stops moving. A sudden stroke explosion
  // means the zone leaked into busy scene texture — keep the last trusted box.
  const pick = (arr: number[], q: number) =>
    arr[Math.min(arr.length - 1, Math.max(0, Math.round((arr.length - 1) * q)))];
  let zx0 = best.x, zy0 = best.y, zx1 = best.x + best.size - 1, zy1 = best.y + best.size - 1;
  let box: [number, number, number, number] | null = null;
  let prevCount = 0;
  const winArea = best.size * best.size;
  let lastGood: [number, number, number, number] | null = null;
  for (let iter = 0; iter < 8; iter++) {
    const xs: number[] = [], ys: number[] = [];
    for (let y = zy0; y <= zy1; y++) {
      const row = y * W;
      for (let x = zx0; x <= zx1; x++) if (stroke[row + x]) { xs.push(x); ys.push(y); }
    }
    if (xs.length < 12) break;
    if (iter > 0 && xs.length > prevCount * 3.5) break; // leaked into the scene
    prevCount = xs.length;
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const pad = Math.max(3, Math.round(((pick(xs, 0.95) - pick(xs, 0.05)) + (pick(ys, 0.95) - pick(ys, 0.05))) * 0.14));
    const nx0 = Math.max(0, pick(xs, 0.05) - pad);
    const ny0 = Math.max(0, pick(ys, 0.05) - pad);
    const nx1 = Math.min(W - 1, pick(xs, 0.95) + pad);
    const ny1 = Math.min(H - 1, pick(ys, 0.95) + pad);
    const stable =
      box != null &&
      Math.abs(nx0 - box[0]) <= 1 && Math.abs(ny0 - box[1]) <= 1 &&
      Math.abs(nx1 - box[2]) <= 1 && Math.abs(ny1 - box[3]) <= 1;
    box = [nx0, ny0, nx1, ny1];
    if ((nx1 - nx0 + 1) * (ny1 - ny0 + 1) <= winArea * 8) lastGood = box;
    if (stable) break;
    const dw = Math.max(4, Math.round((nx1 - nx0 + 1) * 0.6));
    const dh = Math.max(3, Math.round((ny1 - ny0 + 1) * 0.4));
    zx0 = Math.max(0, nx0 - dw);
    zy0 = Math.max(0, ny0 - dh);
    zx1 = Math.min(W - 1, nx1 + dw);
    zy1 = Math.min(H - 1, ny1 + dh);
  }
  if (lastGood) box = lastGood;
  // Final pass: a stamp is one text line — re-collect in the box's row band
  // with loose x percentiles so leading characters ("06" in "06 12 '24")
  // join the mask; the window-area cap keeps scene texture from ballooning it.
  if (box) {
    const bandPad = Math.max(4, Math.round((box[3] - box[1] + 1) * 0.25));
    const by0 = Math.max(0, box[1] - bandPad);
    const by1 = Math.min(H - 1, box[3] + bandPad);
    const span = box[2] - box[0] + 1;
    const reach = Math.max(24, Math.round(span * 0.35));
    const xs2: number[] = [];
    for (let y = by0; y <= by1; y++) {
      const row = y * W;
      for (let x = Math.max(0, box[0] - reach); x <= Math.min(W - 1, box[2] + reach); x++) {
        if (stroke[row + x]) xs2.push(x);
      }
    }
    if (xs2.length >= 12) {
      xs2.sort((a, b) => a - b);
      const px = (q: number) =>
        xs2[Math.min(xs2.length - 1, Math.max(0, Math.round((xs2.length - 1) * q)))];
      const x0b = Math.max(0, px(0.02) - 4);
      const x1b = Math.min(W - 1, px(0.98) + 4);
      if ((x1b - x0b + 1) * (box[3] - box[1] + 1) <= winArea * 12) box = [x0b, box[1], x1b, box[3]];
    }
  }
  if (!box) return null;
  const bw = box[2] - box[0] + 1;
  const bh = box[3] - box[1] + 1;
  // a "mark" half the probe wide is a scene feature, not a stamp: refuse it
  if (bw > minDim * 0.5 || bh > minDim * 0.5) return null;
  const sx = imgW / W;
  const sy = imgH / H;
  const fullPad = Math.max(6, Math.round(Math.max(bw, bh) * 0.06));
  const x = Math.max(0, Math.round(box[0] * sx) - fullPad);
  const y = Math.max(0, Math.round(box[1] * sy) - fullPad);
  const w = Math.min(imgW - x, Math.round(bw * sx) + fullPad * 2);
  const h = Math.min(imgH - y, Math.round(bh * sy) + fullPad * 2);
  console.info(
    `[erase][detect] score=${best.score.toFixed(2)} box=${JSON.stringify(box)} strokes=${prevCount} region=${JSON.stringify({ x, y, w, h })}`,
  );
  return { x, y, w, h };
}
