"use client";

// The checkout step in its free-first state: the site launches with nothing
// to buy, so the panel says payments are not open yet and keeps the plan
// facts and the refund policy within reach. When the owner turns payments
// on, the plan's payment button comes back here.
import { useEffect, useState } from "react";
import { uiStringsFor } from "../../lib/ui-strings";

// Plan facts, from the pricing contract the pricing page states once.
const PLANS = [
  {
    id: "pro",
    name: "Pro",
    price: "$6 first month, then $12/mo",
    line: "300 cloud refine jobs a month, batches of 10, and the priority queue.",
  },
  {
    id: "pro-annual",
    name: "Pro yearly",
    price: "$120 a year ($10/mo)",
    line: "300 cloud refine jobs a month, batches of 10, and the priority queue.",
  },
  {
    id: "studio",
    name: "Studio",
    price: "$29/mo",
    line: "1,000 cloud refine jobs a month, batches of 50, output up to 24 MP.",
  },
  {
    id: "studio-annual",
    name: "Studio yearly",
    price: "$290 a year (about $24/mo)",
    line: "1,000 cloud refine jobs a month, batches of 50, output up to 24 MP.",
  },
];

export function CheckoutPanel({ language }: { language?: string | null }) {
  const t = uiStringsFor(language ?? "en");
  const [chosen, setChosen] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("plan");
    if (p && PLANS.some((x) => x.id === p)) setChosen(p);
  }, []);

  const plan = PLANS.find((x) => x.id === chosen) ?? null;

  return (
    <div className="checkout-panel">
      <h2>{t.checkoutPanelTitle}</h2>
      <p className="checkout-quiet">{t.checkoutComingSoon}</p>
      {plan ? (
        <>
          <div className="checkout-plan">
            <h3>{plan.name}</h3>
            <p className="checkout-price">{plan.price}</p>
            <p className="checkout-line">{plan.line}</p>
          </div>
          <p className="checkout-quiet">
            {t.checkoutOtherPlans}:{" "}
            {PLANS.filter((x) => x.id !== plan.id).map((x, i) => (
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
                <p className="checkout-price">{p.price}</p>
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
