"use client";

// Monthly/yearly switch for the pricing page. Both plan sets stay in the
// page's HTML; the toggle only changes which one shows (the platform's
// checkout-link contract). Default period comes from the pricing contract's
// price_display.default_billing = "month".
import { useState, type ReactNode } from "react";
import { uiStringsFor } from "../../lib/ui-strings";

export function BillingToggle({
  language,
  monthly,
  yearly,
}: {
  language?: string | null;
  monthly: ReactNode;
  yearly: ReactNode;
}) {
  const t = uiStringsFor(language ?? "en");
  const [period, setPeriod] = useState<"month" | "year">("month");

  return (
    <div className="billing">
      <div className="billing-toggle" role="group" aria-label={`${t.billingMonthly} / ${t.billingYearly}`}>
        <button
          type="button"
          className="seg"
          aria-pressed={period === "month"}
          onClick={() => setPeriod("month")}
        >
          {t.billingMonthly}
        </button>
        <button
          type="button"
          className="seg"
          aria-pressed={period === "year"}
          onClick={() => setPeriod("year")}
        >
          {t.billingYearly}
        </button>
      </div>
      <div hidden={period !== "month"}>{monthly}</div>
      <div hidden={period !== "year"}>{yearly}</div>
    </div>
  );
}
