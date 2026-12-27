# Change: video-watermark-matrix-hub

Owner-approved 2026-12-27 (「1 总页 + 3 长尾页」 video funnel matrix for
demand validation). This file records the hub-page task's build under the
freeze-order flow: build → QA → preview → owner release. It stops at the
owner-review preview and does not merge itself.

## What this task built

- `content/remove-watermark-from-video.json` — the hub page in the same
  schema as `content/remove-watermark-for-tiktok.json`: SEO title and
  description in the JSON, intro covering the head keyword, an explicit
  up-front range statement, three scope sections (static logo removal —
  works today on frames/images; text/subtitle removal — works today on
  frames/images; moving watermark — under evaluation, not offered, stated
  honestly), rights/compliance copy matching the site-wide line (user-owned
  or authorized content only, 17 U.S.C. § 1202, honest free/paid boundary),
  a jump CTA to the existing free image eraser plus a contact/interest CTA,
  and Article + FAQPage JSON-LD.
- `docs/image-provenance.md` — appended a record that the four video matrix
  pages ship no new image files and reuse the existing CC0 / public-domain /
  site-original pool only. Zero-cost red line kept: no paid dependency, no
  new model, no scraped web imagery, no real video processing engine.

## Explicitly out of this task's scope (wiring task)

Per the plan, the follow-up wiring task owns: registering the route in
`lib/site-config.json` (with the SEO title/description mirrored there per the
change acceptance), registering the native route component in
`components/native/registry.tsx`, sitemap inclusion, the IndexNow + GSC
submission cadence (≤10/day) after release, and verifying the cross-links
against the three long-tail pages built by the parallel content tasks
(`/remove-sora-veo-watermark/`, `/remove-subtitles-from-video/`,
`/remove-moving-watermark-from-video/`).

## Compliance notes

- Interlinks point only to pages on this site; competitor tools are never
  linked and only ever appear as plain text.
- The hub states in its own words that no video upload or processing exists
  here; the moving-watermark section repeats that boundary rather than
  softening it.
