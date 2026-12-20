// Per-page CTA configuration for the SEO content pages. The /alternatives/
// paid entry used to live here before the old-version overwrite wiped it;
// this restores the Get Pro entry led by the $6 first month intro offer,
// with all wording interpolated from site/lib/plans.ts.

import { getPlan } from "./plans";

export interface SeoPageCta {
  label: string;
  href: string;
  primary: boolean;
}

const free = getPlan("free");
const pro = getPlan("pro");

export const ALTERNATIVES_CTAS: SeoPageCta[] = [
  { label: free.ctaLabel, href: free.ctaHref, primary: true },
  { label: pro.ctaLabel, href: pro.ctaHref, primary: true },
  { label: "Cloud refining prices", href: "/pricing/", primary: false },
];

export const SEO_PAGE_CTAS: Record<string, SeoPageCta[]> = {
  "/alternatives/": ALTERNATIVES_CTAS,
};

export function getCtasForPage(path: string): SeoPageCta[] {
  return SEO_PAGE_CTAS[path] ?? [];
}

export const proIntroNote = `Pro is $${pro.pricePerMonthUsd}/mo for ${pro.cloudRefiningsPerMonth} cloud refinings — $${
  pro.introPriceFirstMonthUsd ?? pro.pricePerMonthUsd
} first month for new customers.`;
