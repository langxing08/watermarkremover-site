// Shared vocabulary between a capability contract and the panel that renders
// it. The panel knows these shapes; it never knows which capability it is
// showing, which is what keeps a site's subject matter out of the runtime.

export type CapabilityInput = {
  id: string;
  kind: "file" | "text" | "number" | "select";
  label: string;
  help?: string;
  placeholder?: string;
  required?: boolean;
  accept?: string[];
  multiple?: boolean;
  options?: { value: string; label: string }[];
  multiline?: boolean;
  min?: number;
  max?: number;
  step?: number;
  defaultValue?: string;
};

export type CapabilityOutput = {
  kind: "file" | "text" | "value" | "table";
  label: string;
  downloadName?: string;
  mimeType?: string;
};

export type CapabilityContract = {
  id: string;
  title: string;
  summary: string;
  operation: string;
  params: Record<string, string | number | boolean | string[]>;
  execution: "client" | "server";
  privacy: "in-browser" | "upload-ephemeral";
  privacyNote: string;
  inputs: CapabilityInput[];
  outputs: CapabilityOutput[];
  states: { idle: string; working: string; success: string; error: string; empty: string };
  validation: { id: string; rule: string; message: string }[];
  limits: { maxInputBytes?: number; maxItems?: number; notes?: string };
  telemetry: string[];
};

export type CapabilityValue = string | File | File[] | null;

export type DatasetRow = {
  cells: string[];
  status?: "working" | "expired" | "unconfirmed" | string;
  recordKey?: string;
  evidenceRefs?: string[];
  observedAt?: string;
  sourceUrl?: string;
};
export type Dataset = { columns: string[]; rows: DatasetRow[]; lastCheckedAt?: string };

export type CapabilityRunContext = {
  params: Record<string, string | number | boolean | string[]>;
  dataset?: Dataset;
};

// Every failed run exits through one vocabulary: an enumerable reason, a
// short reasonKey the panel can hang its copy on, the default English
// message, and whether offering a retry makes sense. The backend API mirrors
// this catalogue (FAILURE_REASONS in backend/api.mjs), so a failure means
// the same thing on both sides of a run.
export type CapabilityFailureReason =
  | "unsupported-format"
  | "too-large"
  | "timeout"
  | "network"
  | "provider-error"
  | "model-load"
  | "storage-unavailable"
  | "invalid-input"
  | "no-input"
  | "rate-limited"
  | "not-found"
  | "method-not-allowed"
  | "db-missing"
  | "internal-error"
  | "unknown";

// The failure classes a single run retries once by itself: transient by
// nature, unlike format or size problems where the same input would fail the
// same way again.
export const TRANSIENT_FAILURE_REASONS: readonly CapabilityFailureReason[] = [
  "timeout",
  "provider-error",
  "network",
];

export const FAILURE_COPY: Record<
  CapabilityFailureReason,
  { reasonKey: string; message: string; retryable: boolean }
> = {
  "unsupported-format": {
    reasonKey: "failure.unsupported-format",
    message: "That format isn't supported. Choose a PNG, JPEG, WebP or BMP photo (HEIC works too).",
    retryable: false,
  },
  "too-large": {
    reasonKey: "failure.too-large",
    message: "This photo is larger than the browser can hold. Try a version under 80 MP.",
    retryable: false,
  },
  timeout: {
    reasonKey: "failure.timeout",
    message: "The run took too long and was stopped. Retrying may get it through.",
    retryable: true,
  },
  network: {
    reasonKey: "failure.network",
    message: "The connection dropped. Check the network, then retry.",
    retryable: true,
  },
  "provider-error": {
    reasonKey: "failure.provider-error",
    message: "A processing step failed on the provider side. Retrying usually clears it.",
    retryable: true,
  },
  "model-load": {
    reasonKey: "failure.model-load",
    message: "The on-device model could not load. Retrying usually clears it.",
    retryable: true,
  },
  "storage-unavailable": {
    reasonKey: "failure.storage-unavailable",
    message: "Storage wasn't ready, so the outcome could not be kept. Trying again usually works.",
    retryable: true,
  },
  "invalid-input": {
    reasonKey: "failure.invalid-input",
    message: "Something in the input is missing or malformed.",
    retryable: false,
  },
  "no-input": {
    reasonKey: "failure.no-input",
    message: "Add the input this tool needs, then run it again.",
    retryable: false,
  },
  "rate-limited": {
    reasonKey: "failure.rate-limited",
    message: "Too many tries just now. Wait a little, then retry.",
    retryable: false,
  },
  "not-found": {
    reasonKey: "failure.not-found",
    message: "Nothing answers at this address.",
    retryable: false,
  },
  "method-not-allowed": {
    reasonKey: "failure.method-not-allowed",
    message: "This endpoint needs a different request method.",
    retryable: false,
  },
  "db-missing": {
    reasonKey: "failure.db-missing",
    message: "The database isn't connected yet.",
    retryable: false,
  },
  "internal-error": {
    reasonKey: "failure.internal-error",
    message: "Something failed on the server. Retrying usually works.",
    retryable: true,
  },
  unknown: {
    reasonKey: "failure.unknown",
    message: "Something went wrong. Retrying may help.",
    retryable: true,
  },
};

export type CapabilityResult = {
  // "empty" is the pre-run state (nothing submitted yet), never a run
  // outcome: a run that starts ends "success" or a structured "error".
  status: "success" | "error" | "empty";
  message?: string;
  detail?: string;
  // Structured failure exit (status "error"): why the run failed and whether
  // a retry makes sense. Every failed run carries them, so a failure is
  // never silent and the funnel can count causes; success runs leave them
  // off, which keeps existing success responses exactly as they were.
  reason?: CapabilityFailureReason;
  reasonKey?: string;
  retryable?: boolean;
  retried?: boolean;
  diagnostics?: { label: string; value: string }[];
  file?: { url: string; name: string; bytes: number; mimeType: string };
  text?: string;
  value?: { label: string; value: string; status?: string };
  table?: Dataset & { total: number };
};

export type CapabilityRunner = (
  values: Record<string, CapabilityValue>,
  context: CapabilityRunContext,
) => Promise<CapabilityResult>;

// Coerce an untrusted reason string (a backend answer, a stored prop) onto
// the catalogue; anything unrecognized lands on "unknown" rather than
// inventing a reason on the fly.
export function asFailureReason(value: unknown): CapabilityFailureReason {
  return typeof value === "string" && Object.hasOwn(FAILURE_COPY, value)
    ? (value as CapabilityFailureReason)
    : "unknown";
}

// The one builder for failed runs: an error result always leaves here with
// reason, reasonKey, retryable and a user-readable message; callers only add
// detail or keep the catalogue copy as-is.
export function failureResult(
  reason: CapabilityFailureReason | string,
  options: { message?: string; detail?: string; retried?: boolean } = {},
): CapabilityResult {
  const known = asFailureReason(reason);
  const copy = FAILURE_COPY[known];
  return {
    status: "error",
    reason: known,
    reasonKey: copy.reasonKey,
    retryable: copy.retryable,
    message: options.message ?? copy.message,
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    ...(options.retried ? { retried: true } : {}),
  };
}

// Best-effort classification for thrown errors that carry no explicit
// reason: timeout markers name the timeout, fetch failures the network,
// decode and size complaints format and size, model and runtime trouble the
// model load, storage complaints the database; anything else stays unknown.
export function classifyFailure(error: unknown): CapabilityFailureReason {
  const text = (error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "")).toLowerCase();
  if (/abort|timeout|timed?\s*out/.test(text)) return "timeout";
  if (/network|failed to fetch|fetch failed|connection|offline|socket/.test(text)) return "network";
  if (/unsupported|not supported|format|mime|decode|unreadable|not readable/.test(text)) return "unsupported-format";
  if (/too large|too big|exceeds|megapixel|size limit/.test(text)) return "too-large";
  if (/model|onnx|wasm|inference|session/.test(text)) return "model-load";
  if (/storage|database|\bd1\b|\bsql\b/.test(text)) return "storage-unavailable";
  if (/provider|upstream|server/.test(text)) return "provider-error";
  return "unknown";
}

// Runs one attempt and turns a thrown error into a structured failure, so
// the run pipeline never sees a bare exception.
async function attempt(
  runner: CapabilityRunner,
  values: Record<string, CapabilityValue>,
  context: CapabilityRunContext,
): Promise<CapabilityResult> {
  try {
    return await runner(values, context);
  } catch (error) {
    return failureResult(classifyFailure(error), {
      detail: error instanceof Error ? error.message.slice(0, 200) : undefined,
    });
  }
}

// Wraps a runner so a run always ends complete: a legacy error result
// without the vocabulary is completed in place, and a transient failure
// (timeout, provider-error, network) is retried once inside the same run
// before the final structured answer goes out. Tool panels wrap their
// runners with this, so every run ends in a result or a named failure with
// a retry offer beside it.
export function withFailureRetry(runner: CapabilityRunner): CapabilityRunner {
  return async (values, context) => {
    let first = await attempt(runner, values, context);
    if (first.status === "error" && !first.reason) {
      first = failureResult("unknown", { message: first.message, detail: first.detail });
    }
    if (first.status !== "error") return first;
    const reason = asFailureReason(first.reason);
    if (!TRANSIENT_FAILURE_REASONS.includes(reason)) return first;
    const second = await attempt(runner, values, context);
    if (second.status !== "error") return second;
    return failureResult(asFailureReason(second.reason), {
      message: second.message,
      detail: second.detail ?? first.detail,
      retried: true,
    });
  };
}

export function paramString(params: CapabilityRunContext["params"], key: string, fallback = ""): string {
  const value = params[key];
  return typeof value === "string" ? value : fallback;
}

export function paramNumber(params: CapabilityRunContext["params"], key: string, fallback: number): number {
  const value = Number(params[key]);
  return Number.isFinite(value) ? value : fallback;
}

export function paramList(params: CapabilityRunContext["params"], key: string): string[] {
  const value = params[key];
  return Array.isArray(value) ? value.map(String) : [];
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
