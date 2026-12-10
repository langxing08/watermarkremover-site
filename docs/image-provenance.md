# Image provenance

Where every photo this site ships comes from, under which licence, and whether
a machine or a human made it. Kept in step with the machine-readable records in
`lib/site-config.json` (asset plan) and `public/images/vision-manifest.json`.

## Use-case card images (home page, `#use-cases`)

### `/images/gallery-print-shop.png` — card 4 photo, CC BY-SA 4.0, credited under the photo

- **Source:** [File:HP Latex 3800 Jumbo Printer.jpg](https://commons.wikimedia.org/wiki/File:HP_Latex_3800_Jumbo_Printer.jpg) ([direct](https://commons.wikimedia.org/w/index.php?curid=76365268)), Wikimedia Commons.
- **Author:** Smokeonthewater (own work).
- **Licence:** CC BY-SA 4.0 — commercial use allowed with attribution (recorded
  in `lib/site-config.json`, asset `/images/gallery-print-shop.png`) and
  share-alike for the image file itself.
- **AI-generated?** No — a real photograph of an HP Latex printer in a print
  production hall.
- **Used as:** cropped to 3:2 (1880×1253) as card 4 ("print / client
  handoff") in `components/native/HomePage.tsx` (the `caseMedia` entry
  carrying the `credit` parts). The licence line is shown verbatim under the
  photo — "Photo: Smokeonthewater / Wikimedia Commons, CC BY-SA 4.0" — with
  two links: the author's Commons user page and the Commons file page above.
  Restored by the 2026-12-10 repair, after card 4 briefly carried a picture
  with no verifiable licence (`gallery-prints.png`, below). The file and its
  derived variants ship under this licence record.

### `/images/gallery-prints.png` — withdrawn from the site, licence unknown, must not be used

- **Status:** taken off card 4 by the owner's 2026-12-10 directive ("licence
  unclear → replace it"). It must not ship anywhere on the site again, and
  none of its derived images may be referenced.
- **Why:** no source or licence record for it could be verified — this
  document had no entry for it and no provenance backed the file; its EXIF
  carries "Copyright 2020. All rights reserved.", an all-rights-reserved
  notice that is not a licence to publish from. The credit it carried also
  pointed at a different photograph (the Commons printer picture above), so
  the card misattributed the image it displayed.
- **Where card 4 went:** back to `/images/gallery-print-shop.png` (above)
  with its credit line restored under the photo.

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

- A real CC0/public-domain desk photograph with a genuine camera date stamp
  ("06 12 '24"), credited on the sample chip in the tool (see
  `lib/examples.ts` and the asset record in `lib/site-config.json`).

### `/images/sample-desk-clean.png` (after)

- **Not a hand-made or model-generated picture:** the real export of this
  site's own on-device eraser, captured end-to-end like a visitor's run by
  `scripts/generate-sample-clean.mjs` (loads the sample, marks the date stamp,
  runs the LaMa repair pass in the page's worker, downloads the PNG export).
- Regenerate + validate: `npm run build && node scripts/generate-sample-clean.mjs`
  (serves `dist/`, runs the flow, re-encodes the capture at JPEG q84 under the
  `.png` name, then checks: changes confined to the marked bottom-right
  region, the digits gone, no striped/ghosted banding in the patch, and the
  file re-decoded by a second, independent JPEG decoder).
