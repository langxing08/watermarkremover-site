# Change: growth-expand-synthid-remover

- Date: 2026-12-24
- Route: /ai-watermark-removal/ (existing page, expand — no new URL)
- Trigger: Google Search Console data — query "synthid remover": 26 impressions, 2 clicks, average position 35.7. The query already lands on this page, but the page did not directly cover the phrase.
- Scope: content/ai-watermark-removal.json only (English copy).

## What changed

1. Page title and meta description (and the matching Article schema headline/description) now carry "SynthID remover" while keeping the page's existing intent and canonical route /ai-watermark-removal/.
2. New section inserted as number 3, "What a SynthID remover can and cannot remove": truthful, non-promotional context — what SynthID is, how detection and removal relate to AI watermarks, and the honest boundary (visible marks and metadata come off; the invisible pixel pattern does not, and no tool we know of credibly claims otherwise). No SynthID-bypass claims.
3. The following sections renumbered 4–6; no wording changed in them.
4. One new FAQ entry, "Is there a synthid remover that works?" (mirrored in the FAQPage schema), answered honestly.
5. updatedAt / schema dateModified bumped to 2026-12-24.

## Explicitly not done

- No new route, no sitemap or lib/site-config.json change.
- No edits to /tiktok-ai-label/, /facebook-ai-info/ or /comfyui content (pending P0 three-page change untouched).
- No competitor links or competitor names used as links.
- No claims of bypassing or defeating SynthID; on-device, local-only processing described as-is.

## Status

Per the freeze order this change is staged for preview and owner acceptance only. It is not merged to production and no deployment is performed by this task; Shipsite handles deployment of any accepted merge separately.
