# Image provenance

Where every photo this site ships comes from, under which licence, and whether
a machine or a human made it. Kept in step with the machine-readable records in
`lib/site-config.json` (asset plan) and `public/images/vision-manifest.json`.

## Use-case card images (home page, `#use-cases`)

### `/images/gallery-print-shop.png` — HP Latex printer photo, CC BY-SA 4.0

- **Source:** [File:HP Latex 3800 Jumbo Printer.jpg](https://commons.wikimedia.org/wiki/File:HP_Latex_3800_Jumbo_Printer.jpg) ([direct](https://commons.wikimedia.org/w/index.php?curid=76365268)), Wikimedia Commons.
- **Author:** Smokeonthewater (own work).
- **Licence:** CC BY-SA 4.0 — commercial use allowed with attribution (recorded
  in `lib/site-config.json`, asset `/images/gallery-print-shop.png`) and
  share-alike for the image file itself.
- **AI-generated?** No — a real photograph of an HP Latex printer in a print
  production hall.
- **Used as:** cropped to 3:2 (1880×1253), card 4 ("Deliverables that need
  full quality" / "print / client handoff") on the home page. The card shows
  the photograph with an attribution line beneath it crediting
  [Smokeonthewater](https://commons.wikimedia.org/wiki/User:Smokeonthewater)
  on [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:HP_Latex_3800_Jumbo_Printer.jpg),
  CC BY-SA 4.0 — the credit points to this photograph's own source. The file
  and its derived variants stay in `public/images/` under this licence record.

### `/images/gallery-prints.png` — licence unknown, do not use

- **Source:** unknown. The owner hash-checked the file against the usual
  free-licence records and found no matching source; its EXIF carries an
  "All rights reserved" marker, and no attribution line can be reproduced
  for it.
- **Licence:** unverified — treat as all rights reserved.
- **Do not use:** this file must not appear on any page (including the home
  Deliverables card 4) and neither may its derived variants under
  `public/images/derived/`, until a licence record exists. Removed from the
  home page's Deliverables card in the 2026-12 repair and replaced by
  `/images/gallery-print-shop.png` (above).

### `/images/gallery-ai-tag.png` — replaced in the 2026-12-05 repair

- **Previous file:** an AI-generated picture from Commons,
  [Gare au Gorille (chatGPT 4.0 et Dall-E 3.0)](https://commons.wikimedia.org/wiki/File:Gare_au_Gorille_(chatGPT_4.0_et_Dall-E_3.0).jpg).
  Rejected: its corner badge was **ChatGPT's real logo** (a real brand mark the
  site must not display), and the licence picture was unclear (an uploader
  CC BY-SA tag over an AI image).
- **Current file:** [File:Mulberry Street NYC c1900 LOC 3g04637u.jpg](https://commons.wikimedia.org/wiki/File:Mulberry_Street_NYC_c1900_LOC_3g04637u.jpg)
  — Mulberry Street, New York, c1900, Detroit Publishing Co. (Library of
  Congress collection), on Wikimedia Commons, licence **Public domain**
  (published c1900, pre-1929; Commons `pd`). A real hand-coloured photograph —
  **not AI-generated** — free for any use, commercial included.
- **Corner badge:** synthetic and **fictional** — a plain round "AI" roundel
  with two four-point sparkles, letters drawn as stroke paths. It is not any
  real product's mark and is drawn by `scripts/make-gallery-ai-tag.mjs` (SVG
  overlay, no font dependency).
- **Reproduce:** `node scripts/make-gallery-ai-tag.mjs` — downloads the pinned
  source (sha256 `d710eddbd1e325c2fc0ec8eb707be9ecb3db433ea04c1b9158d185e9e5c870eb`),
  resizes to 960×640, composites the badge, writes JPEG q84 under the `.png`
  name (the byte convention every card image here uses). Derived AVIF/WebP
  variants are rebuilt by the prebuild.
- **Used as:** card 3 ("AI images carry their maker's tag in a corner like
  this") — the badge illustrates the pattern; the alt text says the badge is
  synthetic.

## Sample pair (home page, sample compare block)

### `/samples/desk-stamped.png` (before)

- A real CC0/public-domain desk photograph, credited on the sample chip in the
  tool (see `lib/examples.ts` and the asset record in `lib/site-config.json`).
- The watermark sits **dead centre** in the frame: a date-stamp-style
  "06 12 '24" in amber seven-segment digits with a soft dark shadow, hugging
  no edge or corner. Its suggested mask (the centre box `x 0.34 / y 0.4 /
  w 0.32 / h 0.2` in `lib/examples.ts`) covers it, so "Try this sample" paints
  the mask in the right place.
- The stamp is drawn by `scripts/generate-sample-clean.mjs` as a pure SVG-rect
  overlay (no font dependency). History: the original photograph carried a
  genuine camera date stamp burned into the bottom-right corner; the 2026
  centre-watermark rework removed that corner stamp with this site's own
  eraser (the verified pass that produced the previous clean copy) and drew
  the centre stamp onto the result.
- Regenerate: `npm run build && node scripts/generate-sample-clean.mjs`;
  committed at JPEG quality 95 (4:4:4, progressive) under the `.png` name.

### `/images/sample-desk-clean.png` (after)

- **Not a hand-made or model-generated picture:** the real export of this
  site's own on-device eraser, captured end-to-end like a visitor's run by
  `scripts/generate-sample-clean.mjs` (loads the sample, marks the centre
  watermark with its suggested mask, runs the LaMa repair pass in the page's
  worker, downloads the PNG export).
- Export quality: the capture is re-encoded at **JPEG quality 95 (4:4:4,
  progressive)** under the `.png` name — raised from quality 84 so edges and
  texture stay sharp with no visible softening in the erased centre region.
  The responsive AVIF/WebP variants under `public/images/derived/` and
  `lib/image-manifest.json` are rebuilt from these bytes by the prebuild
  (`scripts/optimize-images.mjs`).
- Regenerate + validate: `npm run build && node scripts/generate-sample-clean.mjs`
  (serves `dist/`, runs the flow, then checks: changes confined to the marked
  centre region, the watermark glyphs gone — against the pre-stamp base on
  the migration run, otherwise by glyph-contrast retention — patch sharpness
  consistent with the surrounding photo, no striped/ghosted banding in the
  patch, and the file re-decoded by a second, independent JPEG decoder).

## Long-tail-page sample clean copies (`public/images/derived/`)

Both files are the verified exports of this site's own on-device eraser on
synthesized samples, produced end to end by
`scripts/generate-sample-clean.mjs` in the same run as the desk pair above.
Unlike the desk pair's responsive variants, nothing larger sits behind them:
the script's verified export is the source, written directly as a 960px-wide
WebP (quality 90). The stamped intermediates stay in `.cache/` and are not
committed. Regenerate: `npm run build && node scripts/generate-sample-clean.mjs`.

### `/images/derived/remove-emoji-clean.w960.webp`

- **Base photo:** this site's own CC0 desk photograph, via its committed
  clean copy `/images/sample-desk-clean.png` — so no date stamp sits under
  the synthesized mark.
- **The mark:** an emoji drawn entirely programmatically — a smiley face of
  plain SVG circles plus one stroked arc, no fonts, no fetched assets — by
  `emojiGeometry` in `scripts/generate-sample-clean.mjs`.
- **How the clean copy is made:** the script loads the synthesized sample
  through the tool's real upload path, brushes a mask over the emoji like a
  visitor, runs the on-device repair pass, downloads the export, and only
  then writes the file — after checking the change stays inside the brushed
  mask, the emoji's strokes are gone by the same local-contrast measure the
  desk flow uses, and the rest of the photo is untouched. The script fails
  loudly instead of shipping a fake clean copy.
- **Licence:** base photograph CC0/public domain; the synthesized emoji and
  this clean copy are the site's own original work — no attribution required.

### `/images/derived/remove-sticker-clean.w960.webp`

- Same pipeline, base photo and licence as the emoji clean copy above; the
  mark is a sticker drawn entirely programmatically — a white-bordered
  rounded badge with a five-point star, plain SVG shapes, no fonts, no
  fetched assets — by `stickerGeometry` in
  `scripts/generate-sample-clean.mjs`, cleaned by the same verified
  on-device run.
