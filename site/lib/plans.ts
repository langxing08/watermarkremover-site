// Canonical plan data for watermarkrm.com. Every paid-entry CTA, plan card
// and price mention reads its numbers from here so copy can't drift from
// prices. Restored after the old-version overwrite wiped the 12-07
// Alternatives work.

export type PlanId = "free" | "pro" | "studio";

export interface Plan {
  id: PlanId;
  name: string;
  pricePerMonthUsd: number;
  /** Introductory first-month price for new customers, when offered. */
  introPriceFirstMonthUsd?: number;
  /** null = the plan has no cloud jobs at all (the free browser version). */
  cloudRefiningsPerMonth: number | null;
  tagline: string;
  features: string[];
  ctaLabel: string;
  ctaHref: string;
  highlighted: boolean;
}

export const INTRO_OFFER_LABEL = "$6 first month";

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    pricePerMonthUsd: 0,
    cloudRefiningsPerMonth: null,
    tagline: "Full removal in your browser, on your device.",
    features: [
      "Runs without a sign-up or a daily credit count",
      "Your photo never leaves your device",
      "Yours to keep using, free, forever",
    ],
    ctaLabel: "Try the free browser tool",
    ctaHref: "/",
    highlighted: false,
  },
  {
    id: "pro",
    name: "Pro",
    pricePerMonthUsd: 12,
    introPriceFirstMonthUsd: 6,
    cloudRefiningsPerMonth: 300,
    tagline: "For stubborn marks the browser model can't lift.",
    features: [
      "300 cloud refinings a month",
      "Stronger cloud model for hard marks",
      "First month $6 for new customers, then $12/mo",
      "The free browser version stays free either way",
    ],
    ctaLabel: `Get Pro — ${INTRO_OFFER_LABEL}`,
    ctaHref: "/pricing/",
    highlighted: true,
  },
  {
    id: "studio",
    name: "Studio",
    pricePerMonthUsd: 29,
    cloudRefiningsPerMonth: 1000,
    tagline: "For batches and client work.",
    features: [
      "1,000 cloud refinings a month",
      "Everything in Pro",
      "About 3 cents per cloud job",
    ],
    ctaLabel: "Get Studio",
    ctaHref: "/pricing/",
    highlighted: false,
  },
];

export function getPlan(id: PlanId): Plan {
  const plan = PLANS.find((entry) => entry.id === id);
  if (!plan) {
    throw new Error(`Unknown plan: ${id}`);
  }
  return plan;
}
