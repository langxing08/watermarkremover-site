# Build note: /remove-sora-veo-watermark/ long-tail page

Task: task_e391ce9159124ae2a6f8 (video watermark matrix, highest-priority long-tail).

## What was built

- `content/remove-sora-veo-watermark.json` — funnel page (intro + explicit scope statement + signup/jump CTAs), authored against the existing `PageContent` schema consumed by `lib/content-loader.ts` and rendered by the existing page pipeline. No component, registry, loader or config changes were made in this task.
- Page structure: intro (why AI videos carry a watermark), scope section (covers AI-generated video watermark questions; explicitly does NOT cover video file processing — no video engine ships on this site; video support under evaluation, requests decide), today-honest-paths steps (still-frame cleanup via the existing free browser eraser, provider export check, signup via `/contact/`), legal section, FAQ, Article + FAQPage JSON-LD, closing CTA.
- Positioning: Sora / Veo (OpenAI / Google) named in plain text only; no outbound links to providers, no links to competitor sites, no competitor links at all.
- Internal links: hub `/remove-watermark-from-video/`, sibling long-tails `/remove-subtitles-from-video/`, `/remove-moving-watermark-from-video/`, image sister pages `/remove-watermark-for-tiktok/`, `/remove-watermark-for-instagram/`, `/remove-watermark-for-etsy/`, `/remove-watermark-for-shopify/`, home tool `/`, contact `/contact/`. Sister long-tail routes and this route's registration live in the matrix wiring task; links resolve once that lands.

## Compliance wording

Matches the site-wide stance: use only on videos you generated or have the right to modify; 17 U.S.C. § 1202 and EU AI Act Article 50 cited; no promises of full-video removal; free/paid boundary stated honestly (free image tool today; video support undecided and not promised).

## Cost red lines

- No paid dependencies added; no new models; nothing uploaded by design of the referenced tool.
- No network image fetching.

## Asset provenance

- This page references no image assets and introduces no new assets. The sample workflow it describes (exporting a still frame into the existing browser eraser) uses the tool and CC0/already-provenance-recorded assets already in `lib/site-config.json` (`assetPlan`), whose records are unchanged by this task.

## Handoff to the wiring task (out of this task's write scope)

- Register route `/remove-sora-veo-watermark/` in `lib/site-config.json` with the SEO title/description from this JSON (dual-write requirement), add sitemap entry, and cross-link the other three matrix pages once their content tasks land.
- IndexNow + GSC submission is post-release only (≤10/day), after the owner approves the preview.
