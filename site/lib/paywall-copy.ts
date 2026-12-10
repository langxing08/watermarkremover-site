// Paid-entry copy for Pro, led by the $6 first month intro offer. Every
// number is interpolated from site/lib/plans.ts so the wording cannot drift
// from the prices (restored with the Alternatives CTA work).

import { INTRO_OFFER_LABEL, getPlan } from "./plans";

const pro = getPlan("pro");

export const getProCtaLabel = pro.ctaLabel;
export const getProCtaHref = pro.ctaHref;
export const proIntroHeadline = `Get Pro — ${INTRO_OFFER_LABEL}`;
export const proIntroSubline = `First month $${
  pro.introPriceFirstMonthUsd ?? pro.pricePerMonthUsd
} for new customers, then $${pro.pricePerMonthUsd}/mo for ${pro.cloudRefiningsPerMonth} cloud refinings. The free browser version stays free either way.`;
