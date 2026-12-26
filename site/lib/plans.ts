// Canonical plan data for watermarkrm.com. Every paid-entry CTA, plan card
// and price mention reads its numbers from here so copy can't drift from
// prices. Restored after the old-version overwrite wiped the 12-07
// Alternatives work.
//
// Sales are open again (owner's 12-20 Waffo ticket; checkout re-opened on
// orq_mwozgh): every paid tier carries enabled=true and a checkout URL of the
// form /api/pay/checkout?plan=<tier>, and nothing ships marked coming soon.
// The same PLANS array feeds /api/pay/status (backend/api.mjs), so the four
// products the platform auto-provisions in Waffo are exactly the four paid
// ids exported here.

export type PlanId = "free" | "pro" | "pro-annual" | "studio" | "studio-annual";

export interface Plan {
  id: PlanId;
  name: string;
  /** Offered right now: the buy button renders and checks out. No tier is gated behind a coming-soon state. */
  enabled: boolean;
  /** How the plan bills — pairs the monthly and annual cards of one tier on the pricing page. */
  billing: "monthly" | "annual";
  /** The charge per month on monthly billing (0 on the free plan). Annual tiers carry their tier's monthly list rate so comparison and save-line math keeps working. */
  pricePerMonthUsd: number;
  /** The once-a-year charge on annual billing; monthly tiers have none. */
  pricePerYearUsd?: number;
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
    enabled: true,
    billing: "monthly",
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
    enabled: true,
    billing: "monthly",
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
    ctaHref: "/api/pay/checkout?plan=pro",
    highlighted: true,
  },
  {
    id: "pro-annual",
    name: "Pro Annual",
    enabled: true,
    billing: "annual",
    pricePerMonthUsd: 12,
    pricePerYearUsd: 120,
    cloudRefiningsPerMonth: 300,
    tagline: "The Pro plan, billed once a year.",
    features: [
      "300 cloud refinings a month",
      "Stronger cloud model for hard marks",
      "$120 a year — two months free versus monthly",
    ],
    ctaLabel: "Get Pro Annual",
    ctaHref: "/api/pay/checkout?plan=pro-annual",
    highlighted: false,
  },
  {
    id: "studio",
    name: "Studio",
    enabled: true,
    billing: "monthly",
    pricePerMonthUsd: 29,
    cloudRefiningsPerMonth: 1000,
    tagline: "For batches and client work.",
    features: [
      "1,000 cloud refinings a month",
      "Everything in Pro",
      "About 3 cents per cloud job",
    ],
    ctaLabel: "Get Studio",
    ctaHref: "/api/pay/checkout?plan=studio",
    highlighted: false,
  },
  {
    id: "studio-annual",
    name: "Studio Annual",
    enabled: true,
    billing: "annual",
    pricePerMonthUsd: 29,
    pricePerYearUsd: 290,
    cloudRefiningsPerMonth: 1000,
    tagline: "The Studio plan, billed once a year.",
    features: [
      "1,000 cloud refinings a month",
      "Everything in Pro",
      "About 3 cents per cloud job",
      "$290 a year — two months free versus monthly",
    ],
    ctaLabel: "Get Studio Annual",
    ctaHref: "/api/pay/checkout?plan=studio-annual",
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
