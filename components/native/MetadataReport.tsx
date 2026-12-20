"use client";
import { fmt, bytesShort } from "./fmt";

// The metadata report tool: reads a photo's EXIF, GPS, XMP, C2PA content
// credentials and AI-generator traces entirely in the browser, then exports
// a clean copy with those segments stripped bit-exactly (JPEG/PNG/WebP
// segment surgery — the picture bytes are untouched). Nothing uploads.

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { UiStrings } from "../../lib/ui-strings";
import { downloadBlob } from "../../lib/safe-download";
import { takeMetadataHandoff } from "../../lib/handoff";
import { trackTask, trackTaskError } from "../../lib/analytics";

import { ACCEPT } from "../../lib/accept";

// A real camera sample with EXIF intact (CC0-licensed), so the report has
// something honest to read — the same example pattern as the erase card.
const REPORT_EXAMPLES = [{ src: "/samples/metadata-sample.jpg" }];

type Gps = { lat: number; lon: number };

type PhotoReport = {
  fileName: string;
  format: string;
  bytes: number;
  camera?: string;
  software?: string;
  taken?: string;
  gps?: Gps | null;
  credentials: boolean;
  aiTraces: string[];
};

type Clean = { blob: Blob; ext: string };

type Load = { file: File; report: PhotoReport; clean: Clean | null };

// -- byte helpers -----------------------------------------------------------

function latin1(u8: Uint8Array): string {
  let out = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < u8.length; i += CHUNK) {
    out += String.fromCharCode.apply(
      null,
      Array.from(u8.subarray(i, i + CHUNK)) as unknown as number[]
    );
  }
  return out;
}

function concatParts(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function detectFormat(u8: Uint8Array): string | null {
  if (u8.length > 3 && u8[0] === 0xff && u8[1] === 0xd8) return "JPEG";
  if (
    u8.length > 8 &&
    u8[0] === 0x89 &&
    u8[1] === 0x50 &&
    u8[2] === 0x4e &&
    u8[3] === 0x47
  )
    return "PNG";
  if (
    u8.length > 12 &&
    latin1(u8.subarray(0, 4)) === "RIFF" &&
    latin1(u8.subarray(8, 12)) === "WEBP"
  )
    return "WebP";
  if (u8.length > 2 && u8[0] === 0x42 && u8[1] === 0x4d) return "BMP";
  if (u8.length > 12 && latin1(u8.subarray(4, 8)) === "ftyp") {
    const brand = latin1(u8.subarray(8, 12)).toLowerCase();
    if (
      brand.startsWith("heic") ||
      brand.startsWith("heix") ||
      brand.startsWith("heif") ||
      brand.startsWith("mif1")
    )
      return "HEIC";
  }
  return null;
}

// -- TIFF / EXIF ------------------------------------------------------------

const TIFF_TYPE_SIZE: Record<number, number> = {
  1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8,
};

type Exif = {
  camera?: string;
  software?: string;
  taken?: string;
  gps?: Gps;
};

function parseTiff(u8: Uint8Array, start: number): Exif {
  const out: Exif = {};
  try {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (start + 8 > u8.length) return out;
    const le = dv.getUint16(start, false) === 0x4949;
    const u16 = (o: number) => dv.getUint16(o, le);
    const u32 = (o: number) => dv.getUint32(o, le);
    if (u16(start + 2) !== 42) return out;
    const readAscii = (off: number, count: number) => {
      let s = "";
      const end = Math.min(off + count, u8.length);
      for (let i = off; i < end; i++) {
        const c = u8[i];
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      return s.trim();
    };
    const readRationals = (off: number, count: number) => {
      const vals: number[] = [];
      for (let i = 0; i < count; i++) {
        const num = u32(off + i * 8);
        const den = u32(off + i * 8 + 4);
        vals.push(den === 0 ? 0 : num / den);
      }
      return vals;
    };
    let exifPtr = 0;
    let gpsPtr = 0;
    const walk = (ifdStart: number, depth: number) => {
      if (depth > 2 || ifdStart + 2 > u8.length) return;
      const n = u16(ifdStart);
      if (n > 512) return;
      for (let i = 0; i < n; i++) {
        const e = ifdStart + 2 + i * 12;
        if (e + 12 > u8.length) return;
        const tag = u16(e);
        const type = u16(e + 2);
        const count = u32(e + 4);
        const unit = TIFF_TYPE_SIZE[type] ?? 1;
        const total = unit * count;
        const off = total <= 4 ? e + 8 : start + u32(e + 8);
        if (off + total > u8.length) continue;
        const ascii = readAscii(off, count);
        if (tag === 0x010f && ascii) out.camera = ascii;
        else if (tag === 0x0110 && ascii)
          out.camera = out.camera ? `${out.camera} · ${ascii}` : ascii;
        else if (tag === 0x0131 && ascii) out.software = ascii;
        else if (tag === 0x9003 && ascii) out.taken = ascii;
        else if (tag === 0x0132 && ascii && !out.taken) out.taken = ascii;
        else if (tag === 0x8769 && depth === 0) exifPtr = u32(e + 8);
        else if (tag === 0x8825 && depth === 0) gpsPtr = u32(e + 8);
      }
      if (exifPtr && depth === 0) {
        const p = exifPtr;
        exifPtr = 0;
        walk(start + p, depth + 1);
      }
      if (gpsPtr && depth === 0) {
        const gp = start + gpsPtr;
        if (gp + 2 <= u8.length) {
          const gn = u16(gp);
          let latRef = "";
          let lonRef = "";
          let lat: number[] = [];
          let lon: number[] = [];
          for (let i = 0; i < gn && i < 64; i++) {
            const e = gp + 2 + i * 12;
            if (e + 12 > u8.length) break;
            const tag = u16(e);
            const type = u16(e + 2);
            const count = u32(e + 4);
            const unit = TIFF_TYPE_SIZE[type] ?? 1;
            const total = unit * count;
            const off = total <= 4 ? e + 8 : start + u32(e + 8);
            if (off + total > u8.length) continue;
            if (tag === 1) latRef = readAscii(off, count);
            else if (tag === 3) lonRef = readAscii(off, count);
            else if (tag === 2) lat = readRationals(off, count);
            else if (tag === 4) lon = readRationals(off, count);
          }
          const dec = (v: number[]) =>
            v.length >= 3
              ? v[0] + v[1] / 60 + v[2] / 3600
              : v[0] || 0;
          if (lat.length && lon.length) {
            let la = dec(lat);
            let lo = dec(lon);
            if (latRef === "S") la = -la;
            if (lonRef === "W") lo = -lo;
            out.gps = { lat: la, lon: lo };
          }
        }
      }
    };
    walk(start + u32(start + 4), 0);
  } catch {
    // malformed EXIF: report what we have
  }
  return out;
}

function findJpegExif(u8: Uint8Array): number {
  let i = 2;
  while (i + 4 < u8.length) {
    if (u8[i] !== 0xff) break;
    const m = u8[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    if (m === 0xda) break;
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if (len < 2) break;
    if (m === 0xe1 && len >= 8) {
      const sig = "Exif\0\0";
      let ok = true;
      for (let k = 0; k < 6; k++)
        if (u8[i + 4 + k] !== sig.charCodeAt(k)) {
          ok = false;
          break;
        }
      if (ok) return i + 10;
    }
    i += 2 + len;
  }
  return -1;
}

// JPEG APPn/COM payload regions, for XMP/text scans
function jpegRegions(u8: Uint8Array): string[] {
  const out: string[] = [];
  let i = 2;
  while (i + 4 < u8.length) {
    if (u8[i] !== 0xff) break;
    const m = u8[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    if (m === 0xda) break;
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if (len < 2) break;
    if (m === 0xfe || (m >= 0xe0 && m <= 0xef))
      out.push(latin1(u8.subarray(i + 4, Math.min(i + 2 + len, u8.length))));
    i += 2 + len;
  }
  return out;
}

// -- PNG --------------------------------------------------------------------

type Chunk = { type: string; data: Uint8Array };

function pngChunks(u8: Uint8Array): Chunk[] {
  const out: Chunk[] = [];
  try {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let i = 8;
    while (i + 12 <= u8.length) {
      const len = dv.getUint32(i, false);
      const type = latin1(u8.subarray(i + 4, i + 8));
      if (i + 12 + len > u8.length) break;
      out.push({ type, data: u8.subarray(i + 8, i + 8 + len) });
      i += 12 + len;
      if (type === "IEND") break;
    }
  } catch {
    // fall through with what we collected
  }
  return out;
}

function pngTextRegions(chunks: Chunk[]): string[] {
  const out: string[] = [];
  const td = new TextDecoder("utf-8", { fatal: false });
  for (const c of chunks) {
    if (c.type === "tEXt") {
      const z = c.data.indexOf(0);
      if (z > 0) {
        out.push(latin1(c.data.subarray(0, z)));
        out.push(latin1(c.data.subarray(z + 1)));
      }
    } else if (c.type === "iTXt") {
      const z1 = c.data.indexOf(0);
      if (z1 <= 0) continue;
      out.push(latin1(c.data.subarray(0, z1)));
      // keyword \0 comp(1) method(1) lang \0 translated \0 text
      let p = z1 + 3;
      const z2 = c.data.indexOf(0, p);
      if (z2 < 0) continue;
      p = z2 + 1;
      const z3 = c.data.indexOf(0, p);
      if (z3 < 0) continue;
      p = z3 + 1;
      out.push(td.decode(c.data.subarray(p)));
    } else if (c.type === "zTXt") {
      const z = c.data.indexOf(0);
      if (z > 0) out.push(latin1(c.data.subarray(0, z)));
    }
  }
  return out;
}

// -- WebP -------------------------------------------------------------------

type RiffChunk = { type: string; data: Uint8Array; offset: number; total: number };

function webpChunks(u8: Uint8Array): RiffChunk[] {
  const out: RiffChunk[] = [];
  try {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let i = 12;
    while (i + 8 <= u8.length) {
      const type = latin1(u8.subarray(i, i + 4));
      const len = dv.getUint32(i + 4, true);
      const total = len + (len % 2);
      if (i + 8 + total > u8.length) break;
      out.push({ type, data: u8.subarray(i + 8, i + 8 + len), offset: i, total });
      i += 8 + total;
    }
  } catch {
    // fall through
  }
  return out;
}

// -- generator traces and XMP ----------------------------------------------

const AI_PATTERNS: Array<[RegExp, string]> = [
  [/midjourney/i, "Midjourney"],
  [/adobe\s+firefly/i, "Adobe Firefly"],
  [/dall[-· ]?e|openai|chatgpt/i, "OpenAI (DALL·E / ChatGPT)"],
  [/stable\s+diffusion|comfyui|automatic1111/i, "Stable Diffusion / ComfyUI"],
  [/made\s+with\s+google\s+ai|deepmind|synthid|nano\s+banana|gemini/i, "Google AI (Gemini / Nano Banana)"],
  [/meta\s+ai|imagine\s+with\s+meta/i, "Meta AI"],
  [/\bgrok\b/i, "Grok"],
];

function xmpCreatorTool(text: string): string | undefined {
  const attr = text.match(/xmp:CreatorTool="([^"<]{1,120})"/);
  if (attr) return attr[1].trim();
  const el = text.match(/<xmp:CreatorTool>([^<]{1,120})<\/xmp:CreatorTool>/);
  if (el) return el[1].trim();
  const dc = text.match(/<dc:description>[\s\S]{0,400}?<rdf:li[^>]*>([^<]{1,120})<\/rdf:li>/);
  return dc ? dc[1].trim() : undefined;
}

function fmtGps(g: Gps): string {
  const la = `${Math.abs(g.lat).toFixed(4)}° ${g.lat >= 0 ? "N" : "S"}`;
  const lo = `${Math.abs(g.lon).toFixed(4)}° ${g.lon >= 0 ? "E" : "W"}`;
  return `${la}, ${lo}`;
}

function fmtTaken(s: string): string {
  return s.replace(/^(\d{4}):(\d{2}):/, "$1-$2-");
}

// -- clean-copy builders (bit-exact strip) ----------------------------------

function stripJpegSegments(u8: Uint8Array): Uint8Array | null {
  if (u8.length < 4 || u8[0] !== 0xff || u8[1] !== 0xd8) return null;
  const parts: Uint8Array[] = [u8.subarray(0, 2)];
  let i = 2;
  while (i + 1 < u8.length) {
    if (u8[i] !== 0xff) return null;
    const m = u8[i + 1];
    if (m === 0xff) {
      i += 1;
      continue;
    }
    if (m === 0xd9) {
      parts.push(u8.subarray(i, i + 2));
      i += 2;
      break;
    }
    if (m === 0xda) {
      parts.push(u8.subarray(i));
      i = u8.length;
      break;
    }
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      parts.push(u8.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > u8.length) return null;
    const len = (u8[i + 2] << 8) | u8[i + 3];
    if (len < 2 || i + 2 + len > u8.length) return null;
    const isApp = m >= 0xe0 && m <= 0xef;
    if (!isApp && m !== 0xfe) parts.push(u8.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  if (i < u8.length) parts.push(u8.subarray(i));
  return concatParts(parts);
}

function stripPngMeta(u8: Uint8Array): Uint8Array | null {
  if (u8.length < 8) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) if (u8[i] !== sig[i]) return null;
  try {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const parts: Uint8Array[] = [u8.subarray(0, 8)];
    const keep = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS"]);
    let i = 8;
    while (i + 12 <= u8.length) {
      const len = dv.getUint32(i, false);
      const type = latin1(u8.subarray(i + 4, i + 8));
      if (i + 12 + len > u8.length) return null;
      if (keep.has(type)) parts.push(u8.subarray(i, i + 12 + len));
      i += 12 + len;
      if (type === "IEND") return concatParts(parts);
    }
  } catch {
    return null;
  }
  return null;
}

function stripWebPMeta(u8: Uint8Array): Uint8Array | null {
  if (u8.length < 12) return null;
  if (latin1(u8.subarray(0, 4)) !== "RIFF" || latin1(u8.subarray(8, 12)) !== "WEBP")
    return null;
  try {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const parts: Uint8Array[] = [u8.subarray(0, 12)];
    let i = 12;
    while (i + 8 <= u8.length) {
      const type = latin1(u8.subarray(i, i + 4));
      const len = dv.getUint32(i + 4, true);
      const total = len + (len % 2);
      if (i + 8 + total > u8.length) return null;
      if (type !== "EXIF" && type !== "XMP ")
        parts.push(u8.subarray(i, i + 8 + total));
      i += 8 + total;
    }
    const out = concatParts(parts);
    new DataView(out.buffer).setUint32(4, out.length - 8, true);
    return out;
  } catch {
    return null;
  }
}

async function canvasClean(file: File): Promise<Clean | null> {
  try {
    const bmp = await createImageBitmap(file);
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      c.toBlob(resolve, "image/png")
    );
    return blob ? { blob, ext: "png" } : null;
  } catch {
    return null;
  }
}

// -- analysis ---------------------------------------------------------------

function analyze(file: File, u8: Uint8Array): PhotoReport {
  const format = detectFormat(u8) ?? "Unknown";
  const text = latin1(u8);
  let regions: string[] = [];
  let exif: Exif = {};
  let softwareXmp: string | undefined;

  if (format === "JPEG") {
    regions = jpegRegions(u8);
    const exifStart = findJpegExif(u8);
    if (exifStart >= 0) exif = parseTiff(u8, exifStart);
  } else if (format === "PNG") {
    const chunks = pngChunks(u8);
    regions = pngTextRegions(chunks);
    const exifChunk = chunks.find((c) => c.type === "eXIf");
    if (exifChunk) exif = parseTiff(exifChunk.data, 0);
    for (const c of chunks) {
      if (c.type === "tEXt" || c.type === "iTXt" || c.type === "zTXt") {
        const m = latin1(c.data).match(/^Software\0(.{0,120})/);
        if (m) exif.software = m[1].trim();
      }
    }
  } else if (format === "WebP") {
    const chunks = webpChunks(u8);
    const exifChunk = chunks.find((c) => c.type === "EXIF");
    if (exifChunk) {
      const d = exifChunk.data;
      const hasSig = d.length > 6 && latin1(d.subarray(0, 6)) === "Exif\0\0";
      exif = parseTiff(d, hasSig ? 6 : 0);
    }
    const xmpChunk = chunks.find((c) => c.type === "XMP ");
    if (xmpChunk) regions.push(latin1(xmpChunk.data));
  } else {
    // BMP carries no metadata region; HEIC boxes are scanned via the raw text
    const xmp = text.match(/<x:xmpmeta[\s\S]{0,20000}?<\/x:xmpmeta>/);
    if (xmp) regions.push(xmp[0]);
  }

  const regionText = regions.join("\n");
  softwareXmp = xmpCreatorTool(regionText);

  const aiTraces: string[] = [];
  for (const [re, name] of AI_PATTERNS) {
    if (re.test(text) && !aiTraces.includes(name)) aiTraces.push(name);
  }

  const credentials = /c2pa|jumbf|contentcredentials/i.test(text);

  return {
    fileName: file.name,
    format,
    bytes: file.size,
    camera: exif.camera,
    software: exif.software ?? softwareXmp,
    taken: exif.taken ? fmtTaken(exif.taken) : undefined,
    gps: exif.gps ?? null,
    credentials,
    aiTraces,
  };
}

// -- component --------------------------------------------------------------

export default function MetadataReport({
  strings: t,
  hosted,
  active = true,
  hostFile,
  onHostFile,
  onHostClear,
  onPickShared,
  onActivate,
  panelId,
  tabId,
}: {
  strings: UiStrings;
  // Hosted inside HomeToolCard (P25): no card chrome, no own empty dropzone;
  // the host owns the one picker and hands files down through hostFile, so
  // the same photo serves both modes without a second pick.
  hosted?: boolean;
  active?: boolean;
  hostFile?: { file: File; key: number; autoRun?: boolean } | null;
  onHostFile?: (file: File) => void;
  onHostClear?: () => void;
  onPickShared?: () => void;
  // A file landing through THIS pane's own entry (its hidden input or one of
  // its sample buttons) means the visitor aimed at this mode: the host
  // surfaces the pane instead of leaving it ready but hidden (P39: the
  // interface reflects the new state). The host's adoption path (hostFile)
  // stays hint-free — a photo dropped on the card keeps the mode it was
  // dropped in.
  onActivate?: () => void;
  // hosted inside the home card's switch: the pane presents as the tab panel
  // the mode tab controls (role + aria-labelledby), so assistive tech — and
  // QA's probe, which opens a tool in a closed tab panel by clicking its tab
  // like a visitor would — can reach it from the default erase view.
  panelId?: string;
  tabId?: string;
}) {
  const [phase, setPhase] = useState<"empty" | "ready" | "working" | "report">("empty");
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [load, setLoad] = useState<Load | null>(null);
  const [cleanBytes, setCleanBytes] = useState<number | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [statusBad, setStatusBad] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // The empty dropzone is a <label> for the file input at the card's foot:
  // one native picker path serves a click anywhere in the box (the erase
  // card's pattern), so the box's pointer cursor is honest.
  const pickerId = useId();
  // The file this pane last adopted or pushed up (see the erase pane).
  const lastFileRef = useRef<File | null>(null);

  const choose = useCallback((file: File) => {
    setPendingFile(file);
    setLoad(null);
    setCleanBytes(null);
    setExportMsg(null);
    setStatus(null);
    setStatusBad(false);
    setPhase("ready");
  }, []);

  const run = useCallback(
    async (fileArg?: File) => {
      const file = fileArg ?? pendingFile;
      if (!file) return;
      trackTask("metadata-report", "start");
      setPhase("working");
      setStatus(null);
      setStatusBad(false);
      setExportMsg(null);
      setCleanBytes(null);
      setLoad(null);
      try {
        const u8 = new Uint8Array(await file.arrayBuffer());
        const format = detectFormat(u8);
        if (!format) {
          setStatus(t.errUnsupported);
          setStatusBad(true);
          setPhase("empty");
          return;
        }
        const report = analyze(file, u8);
        let clean: Clean | null = null;
        if (format === "JPEG") {
          const s = stripJpegSegments(u8);
          if (s) clean = { blob: new Blob([s as unknown as BlobPart], { type: "image/jpeg" }), ext: "jpg" };
        } else if (format === "PNG") {
          const s = stripPngMeta(u8);
          if (s) clean = { blob: new Blob([s as unknown as BlobPart], { type: "image/png" }), ext: "png" };
        } else if (format === "WebP") {
          const s = stripWebPMeta(u8);
          if (s) clean = { blob: new Blob([s as unknown as BlobPart], { type: "image/webp" }), ext: "webp" };
        }
        setLoad({ file, report, clean });
        setPhase("report");
        trackTask("metadata-report", "complete");
        const nothing =
          !report.camera &&
          !report.software &&
          !report.taken &&
          !report.gps &&
          !report.credentials &&
          report.aiTraces.length === 0;
        if (nothing) setStatus(t.reportNone);
      } catch {
        trackTaskError("metadata-report", "decode");
        setStatus(t.errDecode);
        setStatusBad(true);
        setPhase("empty");
      }
    },
    [t, pendingFile]
  );

  const resetTool = useCallback(() => {
    setPendingFile(null);
    setLoad(null);
    setCleanBytes(null);
    setExportMsg(null);
    setStatus(null);
    setStatusBad(false);
    setPhase("empty");
    if (fileRef.current) fileRef.current.value = "";
    // hosted: the host owns the shared file, so a reset empties the other
    // mode's pane and brings the shared dropzone back
    lastFileRef.current = null;
    onHostClear?.();
  }, [onHostClear]);

  const startMetaRun = useCallback(() => {
    if (phase === "empty") {
      // hosted: the shared dropzone owns the one picker
      if (hosted && onPickShared) {
        onPickShared();
        return;
      }
      fileRef.current?.click();
      return;
    }
    if (phase === "working") return;
    if (phase === "report") {
      resetTool();
      return;
    }
    void run();
  }, [phase, resetTool, run, hosted, onPickShared]);

  const doExport = useCallback(async () => {
    if (!load) return;
    setBusy(true);
    setStatus(null);
    setStatusBad(false);
    try {
      let target = load.clean;
      if (!target) target = await canvasClean(load.file);
      if (!target) {
        setStatus(t.errDecode);
        setStatusBad(true);
        return;
      }
      const base = load.file.name.replace(/\.[^.]+$/, "");
      const name = `${base}-clean.${target.ext}`;
      // The one guarded download path (lib/safe-download.ts): the anchor's
      // target is always a verified blob: object URL, never a computed
      // location write.
      downloadBlob(target.blob, name);
      trackTask("metadata-report", "export", { ext: target.ext });
      setCleanBytes(target.blob.size);
      setExportMsg(fmt(t.reportExportDone));
    } finally {
      setBusy(false);
    }
  }, [load, t]);

  // Example controls: a real EXIF-bearing camera sample, the same pattern as
  // the erase card. The row stays present, enabled and clickable after a
  // report has run; pressing a sample restarts the flow with it.
  const loadReportExample = useCallback((example: { src: string }) => {
    setStatus(null);
    setStatusBad(false);
    void (async () => {
      try {
        const response = await fetch(example.src);
        if (!response.ok) throw new Error(`http ${response.status}`);
        const blob = await response.blob();
        const name = example.src.split("/").pop() ?? "sample.jpg";
        const file = new File([blob], name, { type: blob.type || "image/jpeg" });
        // hosted: hand the sample to the shared host so the erase mode
        // serves the same photo without a second pick
        if (onHostFile) {
          lastFileRef.current = file;
          onHostFile(file);
        }
        // this pane's own sample: surface the pane it belongs to
        onActivate?.();
        choose(file);
      } catch {
        setStatus(t.errDecode);
        setStatusBad(true);
      }
    })();
  }, [choose, t, onHostFile, onActivate]);

  // hosted: adopt the file the host's shared picker (or the erase pane)
  // handed in; skip when this pane loaded it itself. A cleared host file
  // resets this pane too.
  useEffect(() => {
    if (!hosted) return;
    if (!hostFile) {
      if (lastFileRef.current) {
        lastFileRef.current = null;
        resetTool();
      }
      return;
    }
    if (hostFile.file === lastFileRef.current) return;
    lastFileRef.current = hostFile.file;
    choose(hostFile.file);
    // the erase pane's hand-off ("Check it →"): the clean copy lands already
    // aimed at this mode, so the report runs at once — the visitor sees the
    // metadata is gone without a second press
    if (hostFile.autoRun) void run(hostFile.file);
  }, [hosted, hostFile, choose, resetTool, run]);

  // Standalone on /remove-metadata-from-photo/: the eraser's "Check it →"
  // hand-off passes the exported clean copy through IndexedDB (lib/handoff.ts,
  // P26 — nothing re-uploads). Take it once on mount and run the report at
  // once, so the visitor lands on the report for the file they just cleaned.
  useEffect(() => {
    if (hosted) return;
    let cancelled = false;
    void (async () => {
      const handed = await takeMetadataHandoff();
      if (!handed || cancelled) return;
      choose(handed);
      void run(handed);
    })();
    return () => {
      cancelled = true;
    };
  }, [hosted, choose, run]);

  const r = load?.report;
  const metaLabel = phase === "empty" ? t.choosePhotoFirst : phase === "working" ? t.reportExportWorking : phase === "report" ? t.reportAnother : t.reportPrimary;
  const metaDim = phase === "working";
  // Legacy hosted quiet strip (the old home-card mode switch): no caller
  // hosts this pane any more — the metadata check lives on its own page,
  // /remove-metadata-from-photo/ (owner call 2026-12), and the eraser hands
  // its clean copy over through IndexedDB. The strip stays only so a future
  // host of this pane keeps a visible entry on its default view instead of
  // hiding the pane behind a tab.
  const quietStrip = hosted && !active && phase === "empty";

  return (
    <div
      id={panelId}
      role={panelId ? "tabpanel" : undefined}
      aria-labelledby={tabId}
      className={(hosted ? "tool-surface report-card" : "toolcard report-card") + (quietStrip ? " mode-quiet" : "")}
      /* a foreign mode holds the card while this pane holds work or a report:
         fold the pane away (its tab brings it back); the quiet strip — the
         phase-empty default view — stays visible */
      hidden={hosted ? !active && phase !== "empty" : undefined}
      data-tool="metadata-report"
      data-capability="metadata-report"
      data-operation="device-read"
      data-state={phase === "report" ? "success" : statusBad ? "error" : phase}
    >
      {!quietStrip && (
        <>
      {phase === "empty" && !hosted && (
        <label
          htmlFor={pickerId}
          className={"dropzone small" + (dragOver ? " dragover" : "")}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const f = e.dataTransfer.files?.[0];
            if (f) choose(f);
          }}
        >
          <h3>{t.reportRead}</h3>
          <p>{t.dropHere}</p>
          <p className="fine">
            The report lists every row the file carries: camera and lens, capture date, GPS
            coordinates, XMP tags and any C2PA software traces.
          </p>
        </label>
      )}
      {phase === "ready" && pendingFile && (
        <div className="editor">
          <div className="file-strip">
            <span className="file-name">{pendingFile.name}</span>
            <button type="button" className="linklike" onClick={hosted && onPickShared ? onPickShared : () => fileRef.current?.click()}>{t.reportChangePhoto}</button>
          </div>
        </div>
      )}
      {/* the start control sits above the report it starts, so on a phone the
          loop reads inputs → start → result → its controls → download */}
      <div className="actions capability-actions tool-actions">
        <button
          type="button"
          className={(phase === "report" ? "btn-outline" : "btn-primary") + " primary" + (metaDim ? " waiting" : "")}
          data-tool-primary
          onClick={startMetaRun}
        >
          {metaLabel}
        </button>
      </div>
      <p className={"status" + (statusBad ? " bad" : "")} role="status" aria-live="polite" data-tool-error={statusBad || undefined} data-tool-output={statusBad || undefined}>
        {status ?? ""}
      </p>
      {phase === "report" && r && (
        <div className="editor" data-tool-output>
          <div className="file-strip">
            <span className="file-name">{r.fileName}</span>
            <span>{bytesShort(r.bytes)}</span>
            <button
              type="button"
              className="linklike"
              onClick={hosted && onPickShared ? onPickShared : () => fileRef.current?.click()}
            >
              {t.changePhoto}
            </button>
          </div>
          <>
              <dl className="report">
                <div className="row">
                  <dt>{t.reportFileRow}</dt>
                  <dd>{r.fileName}</dd>
                </div>
                <div className="row">
                  <dt>{t.reportFormatRow}</dt>
                  <dd>{r.format}</dd>
                </div>
                <div className="row">
                  <dt>{t.reportSizeRow}</dt>
                  <dd>
                    {bytesShort(r.bytes)}
                    {cleanBytes != null && <> → {bytesShort(cleanBytes)}</>}
                  </dd>
                </div>
                {r.taken && (
                  <div className="row">
                    <dt>{t.reportTakenRow}</dt>
                    <dd>{r.taken}</dd>
                  </div>
                )}
                {r.camera && (
                  <div className="row">
                    <dt>{t.reportCameraRow}</dt>
                    <dd>{r.camera}</dd>
                  </div>
                )}
                {r.software && (
                  <div className="row">
                    <dt>{t.reportModifiedRow}</dt>
                    <dd>{r.software}</dd>
                  </div>
                )}
                <div className="row">
                  <dt>{t.reportGpsRow}</dt>
                  <dd className={r.gps ? "gps-on" : undefined}>
                    {r.gps ? fmt(t.reportGpsPresent, fmtGps(r.gps)) : t.reportGpsAbsent}
                  </dd>
                </div>
                <div className="row">
                  <dt>{t.reportCredentialsRow}</dt>
                  <dd>{r.credentials ? t.reportCredentialsPresent : t.reportCredentialsAbsent}</dd>
                </div>
                <div className="row">
                  <dt>{t.reportAiRow}</dt>
                  <dd>
                    {r.aiTraces.length
                      ? fmt(t.reportAiPresent, r.aiTraces.join(", "))
                      : t.reportAiAbsent}
                  </dd>
                </div>
              </dl>
              {load?.clean && <p className="meta ok">{t.reportResultLine}</p>}
              <div className="actions">
                <button
                  type="button"
                  className="btn-primary"
                  data-tool-download="clean"
                  onClick={() => void doExport()}
                  disabled={busy}
                >
                  {busy ? t.reportExportWorking : t.reportExportClean}
                </button>
              </div>
              {exportMsg && (
                <p className="status ok" role="status" aria-live="polite">
                  {exportMsg}
                </p>
              )}
              <p className="model-note">{t.reportExportMeta}</p>
            </>
        </div>
      )}
        </>
      )}
      {quietStrip && <p className="quiet-line">{t.homeMetaQuiet}</p>}
      {/* example controls stay present, enabled and clickable after a run:
          pressing a sample restarts the flow with that sample. The markers
          stay on in every state — in the home card's quiet strip the sample
          is this surface's offered example, and the eraser's own example
          scan cannot reach it because each pane scopes its capability. */}
      {REPORT_EXAMPLES.length > 0 && phase !== "working" && (
        <div className="examples">
          <span>{t.examplesLine}</span>
          {REPORT_EXAMPLES.map((example) => (
            <button
              key={example.src}
              type="button"
              className="thumb"
              data-shipsite-example={example.src}
              onClick={() => loadReportExample(example)}
              title={t.exampleMetadataAlt}
            >
              <img src={example.src} alt={t.exampleMetadataAlt} />
            </button>
          ))}
          <span className="example-credit" data-shipsite-example-credit>
            {t.reportExamplesCredit}
          </span>
        </div>
      )}
      <input
        ref={fileRef}
        id={pickerId}
        className="sr-file" aria-label={t.choosePhoto}
        type="file"
        accept={ACCEPT}
        data-tool-input="source"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          // hosted: the host owns the shared file (the other mode follows)
          if (onHostFile) {
            lastFileRef.current = f;
            onHostFile(f);
          }
          // this pane's own entry: surface the pane. A file set straight into
          // a hidden pane (assistive tech, automation, a deep link) must not
          // stay invisible — the card shows the mode the file was aimed at.
          onActivate?.();
          choose(f);
        }}
      />
    </div>
  );
}
