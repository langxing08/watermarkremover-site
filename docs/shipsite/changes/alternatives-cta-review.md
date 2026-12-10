# Alternatives paid entry — restoration record

The 12-07 Alternatives paid entry was lost when a later deploy was cut from
an old commit that predates it. This file records the restored spec in one
place so future reviews have something to compare against.

## What /alternatives/ must show

- A Get Pro paid-entry button, led by the "$6 first month" intro offer — not
  only the price line inside the comparison table.
- It sits in the hero CTA row next to "Try the free browser tool"; "Cloud
  refining prices" stays as the quiet comparison link.
- The hero no longer calls cloud refining "coming soon": Pro is live.

## Price wording — single source: site/lib/plans.ts

- Free: full removal in the browser, no sign-up, no credits, file stays on
  the device.
- Pro: $12/mo for 300 cloud refinings; first month $6 for new customers.
- Studio: $29/mo for 1,000 cloud refinings (about 3 cents per cloud job).

## Where the restoration lives

- `site/lib/plans.ts` — plan data and the canonical CTA labels.
- `site/lib/paywall-copy.ts` — paid-entry copy strings for Pro.
- `site/components/plan-cards.tsx` — plan cards with the $6-first-month CTA.
- `site/lib/seo-pages.ts` — per-page CTA config, including /alternatives/.
- `content/alternatives.json` — the page content the live renderer reads.
