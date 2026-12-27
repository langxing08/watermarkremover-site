# Video watermark matrix — /remove-subtitles-from-video/ content slice

Change: 视频去水印导流页矩阵（1 总页 + 3 长尾页） · Task: task_12f257abd62e42d793ac · Base: 0f0e7685d8b8 · Date: 2026-12-27

## What this task delivered

- `content/remove-subtitles-from-video.json` — long-tail funnel page for subtitle / text watermark removal from video, following the existing content pipeline shape (`content/how-to-remove-watermark-from-photo.json` conventions: slug, canonical, title, description, h1, heroText, sections, faq, schema, closing).
- Structure per the change acceptance: intro body + explicit scope statement + sign-up/jump CTA. No real video-processing engine is claimed or implemented; the page routes to the existing free image/frame eraser (`/`) and the contact form (`/contact/`) for registered interest.
- Scope statement (section `scope`) says exactly: static subtitle/text marks on frames and stills you own — supported today via the browser eraser; whole-video processing — not supported at any price; moving watermarks — under evaluation, see `/remove-moving-watermark-from-video/`; AI-generated video provenance — see `/remove-sora-veo-watermark/`.

## Provenance record

- Zero-cost red line held: no paid dependencies, no new models, no network-fetched imagery. No new image assets at all; any reuse points at the site's existing CC0 / synthesized assets already recorded in `lib/site-config.json` `assetPlan`.
- Compliance wording matches the site-wide line (only content you own or have the right to edit); free/paid boundary stated honestly; no exaggerated promises.
- Competitors and third-party editors (CapCut, DaVinci Resolve, stock agencies) appear as plain text only — zero outbound links to them.

## Handoff to the wiring task

This task did **not** touch `lib/site-config.json`, `components/native/registry.tsx` or the sitemap (outside its writable claims). The wiring task owns:

1. Route registration for `/remove-subtitles-from-video/` (+ the hub and the two sibling long-tail pages) in `lib/site-config.json`, with the same SEO title/description dual-written there and in each content JSON.
2. A `GuidePage`-style registry entry or the deterministic composition, so `PageRenderer` resolves the route without `native_route_missing`.
3. Sitemap inclusion and the cross-link set: four matrix pages interlinked semantically + interlinks to the existing TikTok / Instagram / Etsy / Shopify image sister pages.
4. Post-release (owner says 放行 first): IndexNow + GSC submission, ≤10/日.

## Status

Content built; QA then preview; page stops at owner review (`release owner_review`) — nothing merges until the site owner approves.
