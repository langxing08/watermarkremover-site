import { FAILURE_COPY, enginePrewarmBusy } from "./capability-runtime";

// The accept list every metadata dropzone shares (home card, metadata
// report): one definition so the dropzones cannot drift apart.
export const ACCEPT = ".png,.jpg,.jpeg,.webp,.bmp,.heic,.heif,image/*";

// Guard primitive for the tool entry points (the dead-click change):
// classify a file BEFORE the engine runs, without ever taking the primary
// button away from a readable input. Three verdicts:
// - "accept"           — nothing to flag; the press proceeds exactly as today.
// - "accept-with-hint" — processable, but the panel can say what may happen
//                        and how the system handles it; the press is still
//                        taken and queued (engine warming, a large photo, a
//                        GIF's first frame, HEIC depending on the browser's
//                        decoder).
// - "reject"           — truly unprocessable: an empty or damaged file, or a
//                        format the browser cannot read as a photo. The only
//                        verdict allowed to stop a press, and it always
//                        names the reason.
// This sits beside the existing flow, not in front of it: the dropzone
// accept attribute, the run pipeline and their return values are unchanged,
// and no backup capability is promoted by this file.
export type AcceptVerdict = "accept" | "accept-with-hint" | "reject";

export type PrecheckReason = "unsupported-format" | "damaged-file";

export type AcceptPrecheck = {
  verdict: AcceptVerdict;
  // On "accept-with-hint": what may happen and how the system handles it.
  hint?: string;
  // On "reject" only: why the file truly cannot be processed.
  reason?: PrecheckReason;
  reasonKey?: string;
  message?: string;
};

export type PrecheckOptions = {
  // True while the on-device engine is warming or mid-load. An otherwise
  // readable photo then comes back "accept-with-hint" with the queue note —
  // never disabled, never blocked. Left undefined, the shared runtime's
  // prewarm state decides; pass false to opt out of the hint.
  engineBusy?: boolean;
};

// Derived from ACCEPT itself so the picker filter and this pre-check cannot
// drift apart: png, jpg, jpeg, webp, bmp, heic, heif.
const supportedExtensions = new Set(
  ACCEPT.split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("."))
    .map((entry) => entry.slice(1).toLowerCase()),
);

// Only the first bytes are read, and only to prove a file is NOT a photo.
// Anything the sniff cannot name stays with the decoder, which keeps the
// final word exactly as it does today.
const SIGNATURE_BYTES = 16;

// The contract's maxInputBytes (40 MB): beyond it a run may be slower and
// may be brought down once at decode — an estimate to surface, never a
// reason to block, because the visitor decides.
const LARGE_INPUT_BYTES = 40000000;

type Signature = "photo" | "gif" | "non-image" | "unknown";

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > -1 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : "";
}

function asciiOf(head: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...head.slice(start, end));
}

async function sniffSignature(file: File): Promise<Signature> {
  try {
    const head = new Uint8Array(await file.slice(0, SIGNATURE_BYTES).arrayBuffer());
    if (head.length >= 4 && head[0] === 0x89 && asciiOf(head, 1, 4) === "PNG") return "photo";
    if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "photo";
    if (head.length >= 12 && asciiOf(head, 0, 4) === "RIFF" && asciiOf(head, 8, 12) === "WEBP") {
      return "photo";
    }
    if (head.length >= 2 && asciiOf(head, 0, 2) === "BM") return "photo";
    if (head.length >= 4 && asciiOf(head, 0, 4) === "GIF8") return "gif";
    if (head.length >= 12 && asciiOf(head, 4, 8) === "ftyp") {
      // Photo containers (HEIC/HEIF, AVIF where the browser decodes it)
      // carry these brands; every other ftyp brand is media this tool
      // cannot read as a photo.
      const brand = asciiOf(head, 8, 12);
      return /^(heic|heix|hevc|hevx|heim|heis|hevm|hevs|mif1|msf1|avif|avis)/.test(brand)
        ? "photo"
        : "non-image";
    }
    const nonImageMarkers = [
      "%PDF",
      "PK\x03",
      "7z\xBC\xAF",
      "\x1f\x8B",
      "Rar!",
      "OggS",
      "fLaC",
      "ID3",
      "<?xml",
      "{\\rtf",
      "%!PS",
    ];
    if (
      nonImageMarkers.some(
        (marker) => head.length >= marker.length && asciiOf(head, 0, marker.length) === marker,
      )
    ) {
      return "non-image";
    }
    if (head.length >= 2 && head[0] === 0x4d && head[1] === 0x5a) return "non-image"; // MZ executable
    if (head.length >= 4 && head[0] === 0x7f && asciiOf(head, 1, 4) === "ELF") return "non-image";
    return "unknown";
  } catch {
    return "unknown"; // the head could not be read — never punish the file for that
  }
}

export type BusyKind = "warming" | "queued" | "decoding" | "large";

// Copy helper for the busy/uncertain states: each note says what may happen
// AND how the system will handle it, so a press made during these states
// reads as "kept and queued", never as a dead button.
const BUSY_FEEDBACK: Record<BusyKind, { message: string; suggestion: string }> = {
  warming: {
    message: "The on-device engine is still warming up.",
    suggestion: "Your press is kept and the run starts the moment it's ready — no need to press again.",
  },
  queued: {
    message: "The engine is finishing another run right now.",
    suggestion: "This photo is queued and will process automatically when that one is done.",
  },
  decoding: {
    message: "Still reading your photo.",
    suggestion: "The removal starts the moment it's on screen — this press is kept.",
  },
  large: {
    message: "That photo is large, so this run may take a little longer.",
    suggestion: "Photos over 40 MP are brought down once, at decode, so the run still delivers.",
  },
};

export function busyFeedback(kind: BusyKind): { message: string; suggestion: string } {
  return BUSY_FEEDBACK[kind];
}

// The pre-press guard: hard-rejects only what truly cannot be processed (an
// empty or provably non-photo file, an unsupported format); everything else
// is taken — with hints when the outcome is merely uncertain. Never
// disables, never greys out, never walls a readable input off.
export async function precheckAccept(
  file: File,
  options: PrecheckOptions = {},
): Promise<AcceptPrecheck> {
  const mime = (file.type || "").toLowerCase();
  const ext = extensionOf(file.name || "");

  const reject = (reason: PrecheckReason): AcceptPrecheck => ({
    verdict: "reject",
    reason,
    reasonKey: reason === "damaged-file" ? "precheck.damaged-file" : "precheck.unsupported-format",
    message:
      reason === "damaged-file"
        ? "That file looks damaged — its contents are not a readable photo. Export it as a PNG or JPEG copy and try again."
        : FAILURE_COPY["unsupported-format"].message,
  });

  // An empty file cannot be read by anything: the one damage that is certain
  // before any decode.
  if (file.size === 0) return reject("damaged-file");

  // A concrete non-image type (a PDF, a video, an archive) is an unsupported
  // format. A missing or image/* type never rejects on its own: the decoder
  // and the run pipeline keep the final word there, exactly as today.
  if (mime && !mime.startsWith("image/")) return reject("unsupported-format");

  // Shapes the browser can hold but this pipeline cannot run (vectors,
  // TIFF): unsupported, said plainly — the honest hard case, not a disabled
  // button pretending the input was fine.
  if (
    mime === "image/svg+xml" ||
    ext === "svg" ||
    mime === "image/tiff" ||
    ext === "tif" ||
    ext === "tiff"
  ) {
    return reject("unsupported-format");
  }

  // Content beats labels: bytes that prove the file is not a photo end it —
  // as damage when something claimed it was an image, as an unsupported
  // format when nothing did.
  const claimsPhoto = mime.startsWith("image/") || supportedExtensions.has(ext);
  const signature = await sniffSignature(file);
  if (signature === "non-image") {
    return reject(claimsPhoto ? "damaged-file" : "unsupported-format");
  }

  // From here the file is taken. Hints are advisory only: the press is kept
  // and the run is queued — an uncertain estimate never disables or blocks.
  const hints: string[] = [];
  if (options.engineBusy ?? enginePrewarmBusy()) {
    const note = busyFeedback("warming");
    hints.push(`${note.message} ${note.suggestion}`);
  }
  if (signature === "gif") {
    hints.push("That's a GIF — only its first frame can be processed.");
  }
  if (
    ext === "heic" ||
    ext === "heif" ||
    mime.startsWith("image/heic") ||
    mime.startsWith("image/heif")
  ) {
    hints.push("HEIC works where your browser can decode it; if this one won't open, a PNG or JPEG copy will.");
  }
  if (file.size > LARGE_INPUT_BYTES) {
    const note = busyFeedback("large");
    hints.push(`${note.message} ${note.suggestion}`);
  }

  if (hints.length === 0) return { verdict: "accept" };
  return { verdict: "accept-with-hint", hint: hints.join(" ") };
}
