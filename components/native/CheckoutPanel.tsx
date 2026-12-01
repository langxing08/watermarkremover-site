"use client";

// The checkout step in its free-first state: the site launches with nothing
// to buy, so the panel marks every row "Coming soon" and keeps the plan
// facts and the refund policy within reach. When the owner turns payments
// on, the plan's payment button comes back here.
import { useEffect, useState } from "react";
import { uiStringsFor } from "../../lib/ui-strings";

// Plan facts, from the pricing contract the pricing page states once.
// Monthly and yearly are the same plan with the same allowance, so the
// default list shows each plan once with both prices and one facts line,
// and the yearly deep links (?plan=pro-annual) still land on the yearly
// price in the chosen view.
type Billing = "monthly" | "yearly";

const PLANS = [
  {
    id: "pro",
    name: "Pro",
    price: "$6 first month, then $12/mo",
    yearlyPrice: "$120 a year ($10/mo)",
    line: "300 cloud refine jobs a month, batches of 10, and the priority queue.",
  },
  {
    id: "studio",
    name: "Studio",
    price: "$29/mo",
    yearlyPrice: "$290 a year (about $24/mo)",
    line: "1,000 cloud refine jobs a month, batches of 50, output up to 24 MP.",
  },
];

const ALL_PLAN_LINKS = [
  { id: "pro", name: "Pro" },
  { id: "pro-annual", name: "Pro yearly" },
  { id: "studio", name: "Studio" },
  { id: "studio-annual", name: "Studio yearly" },
];

export function CheckoutPanel({ language }: { language?: string | null }) {
  const t = uiStringsFor(language ?? "en");
  const [chosen, setChosen] = useState<{ id: string; billing: Billing } | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("plan");
    if (!p) return;
    const yearly = p.endsWith("-annual");
    const base = yearly ? p.slice(0, -"-annual".length) : p;
    if (PLANS.some((x) => x.id === base)) setChosen({ id: base, billing: yearly ? "yearly" : "monthly" });
  }, []);

  const plan = chosen ? (PLANS.find((x) => x.id === chosen.id) ?? null) : null;
  const chosenLinkId = chosen ? (chosen.billing === "yearly" ? `${chosen.id}-annual` : chosen.id) : null;

  return (
    <div className="checkout-panel">
      <h2>{t.checkoutPanelTitle}</h2>
      <p className="checkout-quiet">{t.checkoutComingSoon}</p>
      {plan && chosen ? (
        <>
          <div className="checkout-plan">
            <h3>{chosen.billing === "yearly" ? `${plan.name} yearly` : plan.name}</h3>
            <p className="checkout-price">{chosen.billing === "yearly" ? plan.yearlyPrice : plan.price}</p>
            <p className="checkout-line">{plan.line}</p>
          </div>
          <p className="checkout-quiet">
            {t.checkoutOtherPlans}:{" "}
            {ALL_PLAN_LINKS.filter((x) => x.id !== chosenLinkId).map((x, i) => (
              <span key={x.id}>
                {i > 0 ? " · " : ""}
                <a href={`/checkout/?plan=${x.id}`}>{x.name}</a>
              </span>
            ))}
          </p>
        </>
      ) : (
        <div className="checkout-rows">
          {PLANS.map((p) => (
            <div className="checkout-row" key={p.id}>
              <div className="info">
                <h3>{p.name}</h3>
                <p className="checkout-price">
                  {p.price} — or {p.yearlyPrice}
                </p>
                <p className="checkout-line">{p.line}</p>
              </div>
              <span className="plan-soon">{t.comingSoon}</span>
            </div>
          ))}
        </div>
      )}
      <p className="checkout-quiet">
        <a className="linklike" href="/refund-policy/">
          {t.checkoutRefundLink}
        </a>
      </p>
    </div>
  );
}
