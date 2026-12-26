import { PLANS } from "../lib/plans";
import { getProCtaLabel } from "../lib/paywall-copy";

// Plan cards for the pricing surfaces. The Pro card is highlighted and its
// CTA is the shared intro-price lead from lib/paywall-copy ("Get Pro — $6
// first month, then $12/month"), so every paid button quotes the same real
// numbers. Purely presentational: no client hooks, safe to render anywhere.
export function PlanCards() {
  return (
    <div className="grid gap-6 sm:grid-cols-3">
      {PLANS.map((plan) => (
        <div
          key={plan.id}
          className={`flex flex-col rounded-2xl border p-6 ${
            plan.highlighted
              ? "border-emerald-500 bg-emerald-50 shadow-md"
              : "border-neutral-200 bg-white"
          }`}
        >
          <h3 className="text-lg font-semibold text-neutral-900">{plan.name}</h3>
          <p className="mt-1 text-sm text-neutral-600">{plan.tagline}</p>
          <p className="mt-4 text-3xl font-bold text-neutral-900">
            ${plan.pricePerMonthUsd}
            <span className="text-base font-normal text-neutral-600">/mo</span>
          </p>
          {plan.introPriceFirstMonthUsd !== undefined && (
            <p className="mt-1 text-sm font-semibold text-emerald-700">
              ${plan.introPriceFirstMonthUsd} first month for new customers
            </p>
          )}
          {plan.pricePerYearUsd !== undefined && (
            <p className="mt-1 text-sm text-neutral-600">
              ${plan.pricePerYearUsd} billed once a year
            </p>
          )}
          <p className="mt-1 text-sm text-neutral-600">
            {plan.cloudRefiningsPerMonth === null
              ? "No cloud jobs — everything runs on your device"
              : `${plan.cloudRefiningsPerMonth.toLocaleString("en-US")} cloud refinings/mo`}
          </p>
          <ul className="mt-4 flex-1 space-y-2 text-sm text-neutral-700">
            {plan.features.map((feature) => (
              <li key={feature} className="flex gap-2">
                <span aria-hidden="true">✓</span>
                <span>{feature}</span>
              </li>
            ))}
          </ul>
          <a
            href={plan.ctaHref}
            className={`mt-6 inline-block rounded-full px-5 py-2.5 text-center text-sm font-semibold ${
              plan.highlighted
                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                : "border border-neutral-300 text-neutral-800 hover:bg-neutral-100"
            }`}
          >
            {plan.id === "pro" ? getProCtaLabel : plan.ctaLabel}
          </a>
        </div>
      ))}
    </div>
  );
}

export default PlanCards;
