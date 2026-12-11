// Paid-entry copy for Pro, led by the $6 first month intro offer. Every
// number is interpolated from site/lib/plans.ts so the wording cannot drift
// from the prices. This module is the single source of paid-button copy:
// every paid CTA surface (plan cards, paywall offers) imports its label from
// here instead of hand-writing the string.

import { INTRO_OFFER_LABEL, getPlan } from "./plans";

const pro = getPlan("pro");

/** What follows the intro month: "then $12/month" — the terms line under a paid button. */
export const proIntroTerms = `then $${pro.pricePerMonthUsd}/month`;

/** The exact intro-price lead every paid button opens with:
 *  "Get Pro — $6 first month, then $12/month". */
export const proIntroCtaLabel = `Get Pro — ${INTRO_OFFER_LABEL}, ${proIntroTerms}`;

/** The Pro paid button's label — the shared intro-price lead. */
export const getProCtaLabel = proIntroCtaLabel;
export const getProCtaHref = pro.ctaHref;
export const proIntroHeadline = `Get Pro — ${INTRO_OFFER_LABEL}`;
export const proIntroSubline = `First month $${
  pro.introPriceFirstMonthUsd ?? pro.pricePerMonthUsd
} for new customers, then $${pro.pricePerMonthUsd}/mo for ${pro.cloudRefiningsPerMonth} cloud refinings. The free browser version stays free either way.`;
