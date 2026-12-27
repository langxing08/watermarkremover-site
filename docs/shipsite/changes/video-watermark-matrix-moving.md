# Video watermark matrix — moving-watermark long-tail page

Change: video watermark guide matrix (owner-approved 2026-12-27, "1 总页 + 3 长尾页").
Task: build `/remove-moving-watermark-from-video/` content. Base: 41bd5071e67d.

## What this task ships

- `content/remove-moving-watermark-from-video.json` — intro + explicit scope page.

## Scope statement on the page (acceptance core)

- Current support: **static watermarks on frames/images the user owns**, erased by the
  existing free in-browser image tool. Frame-by-frame workflow is manual and stated as such.
- **Moving-watermark removal is under evaluation** — no availability claim, no date,
  no beta/waitlist framing, no paid tier implication.
- No real video processing engine, no video upload, no server-side rendering, no new
  model, no paid dependency of any kind.
- Rights line matches the site-wide wording: only content the user owns or has the
  right to edit.
- Free/paid boundary stated honestly: the site's only paid feature is optional cloud
  refining for images; nothing paid unlocks video capability.
- CTA: jump to the home eraser (primary) and an optional contact-form message to
  inform the moving-watermark evaluation ("报名/跳转", no sign-up required).

## Interlinking

- Semantic links to the three sibling pages: `/remove-watermark-from-video/`,
  `/remove-sora-veo-watermark/`, `/remove-subtitles-from-video/`.
- Links to image sister pages: `/remove-watermark-for-tiktok/`,
  `/remove-watermark-for-instagram/`, `/remove-watermark-for-etsy/`,
  `/remove-watermark-for-shopify/`, plus `/how-to-remove-watermark-from-photo/`,
  `/ai-watermark-removal/`, `/pricing/`, `/contact/`, `/`.
- Competitors: none named, none linked. Policy recorded in the JSON `provenance`
  block: any future competitor mention stays plain text, never a link.

## Provenance

- Zero new assets. Recorded in the JSON `provenance` field: no new imagery, models,
  samples or paid dependencies; no crawler-sourced material; render-time assets, if
  any, come from the existing CC0 / synthesized / own-tool-output set already
  licensed and attributed in `lib/site-config.json` `assetPlan`.

## Owned elsewhere in this change (not this task's write scope)

For the route to render 200 and appear in the sitemap, the matrix-level pass still
needs to cover, in `lib/site-config.json` and the sitemap generator (and, if the
authoring pass requires it, `components/native/registry.tsx`):

1. Route entry for `/remove-moving-watermark-from-video/` with the SEO title and
   description mirrored from this JSON (change acceptance requires both locations).
2. Sitemap inclusion alongside the other three video pages.
3. Native route registration (GuidePage-style intro archetype; this page embeds no tool).
4. IndexNow + GSC submission after release only, ≤10/day.

## Release state

Per the frozen-order process this change stops at preview under `owner_review`.
Nothing merges until the owner says 放行. No deploy, IndexNow or GSC action has been
performed by this task, and none should be until after release.
