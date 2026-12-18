# Nano Banana page — beforeChange baseline & evidence record

Change: 增长策划 · 2026-12-18 — strategies `strat-2026-12-18-e89ce41f` and
`strat-2026-12-18-3086e121`, page `/nano-banana-watermark-remover/`.
Pinned base commit: `3a88e41f6a922b17cd15ffccdeaa7a1e74c62f4d`.

## Runnable baseline

- The repository builds with `npm run build`; the page mounts the site's real
  on-device eraser (`components/native/VariantToolPage.tsx` →
  `WatermarkEraser`), byte-identical with the home tool, so every content
  change on this page ships against a working, runnable tool baseline.
- The sample before/after pair is reproducible end to end:
  `npm run build && node scripts/generate-sample-clean.mjs` regenerates
  `/images/sample-desk-clean.png` from `public/samples/desk-stamped.png` with
  the mask in `lib/examples.ts` and validates the patch (changes confined to
  the marked region, stamp glyphs gone, patch sharpness consistent, file
  re-decoded by an independent second decoder). Pipeline and licence records
  are documented in `docs/image-provenance.md`.

## Authorized samples available

- `public/samples/desk-stamped.png` — CC0/public-domain desk photograph with
  a synthetic centre date stamp drawn by the site's own script (no real
  brand's mark). Licence record: `docs/image-provenance.md` and
  `lib/site-config.json` (asset plan).
- `public/samples/prints-stamped.png` — CC0 corner-logo sample, same
  records.

## 待定 (pending): real Nano Banana–stamped before/after

Both strategies call for 真实前后样例 / 实测前后对比 from a genuine
Nano Banana–stamped file. **Status: 待定.** Exactly what is missing:

1. A licensed **before image actually stamped by Nano Banana** (a Gemini
   2.5 Flash Image output) that the site may republish on the page.
2. A written **permission/licence record** for that file, equivalent to the
   entries in `docs/image-provenance.md`.

Until both artefacts exist, publishing a "real Nano Banana before/after"
would be a staged or unlicensed claim, so the page copy states plainly that
the measured pair shown is the site's own CC0 sample and marks the
genuine-file example as 待定. The item unblocks when the licensed original
and its permission record are added; then the measured pair is published and
this record is updated.

All other items of both strategies (direct answer, mark location + detect
preset, tool entrance, sample preset, visible-vs-SynthID, limits, FAQ set,
back links) shipped against the baseline above.
