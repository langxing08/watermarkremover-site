"use client";

// The checkout step's executable surface: reads ?plan= from the address,
// shows that plan's summary with its data-shipsite-checkout payment button
// and the refund policy linked beside it (as the approved copy promises).
// With no plan chosen, all four plans render, each with its own button.
import { useEffect, useState } from "react";
import { uiStringsFor, fmt } from "../../lib/ui-strings";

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
      {plan ? (
        <>
          <div className="checkout-plan">
            <h3>{plan.name}</h3>
            <p className="checkout-price">{plan.price}</p>
            <p className="checkout-line">{plan.line}</p>
          </div>
          <div className="checkout-actions">
            <a
              className="btn-primary"
              data-shipsite-checkout
              data-product={plan.id}
              href={`/api/pay/checkout?plan=${plan.id}`}
            >
              {fmt(t.checkoutContinue, plan.name)}
            </a>
            <a className="linklike" href="/refund-policy/">
              {t.checkoutRefundLink}
            </a>
          </div>
          <p className="checkout-quiet">{t.checkoutSignInNote}</p>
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
        <>
          <p className="checkout-quiet">{t.checkoutPickLine}</p>
          <div className="checkout-rows">
            {PLANS.map((p) => (
              <div className="checkout-row" key={p.id}>
                <div className="info">
                  <h3>{p.name}</h3>
                  <p className="checkout-price">{p.price}</p>
                  <p className="checkout-line">{p.line}</p>
                </div>
                <a
                  className="btn-primary"
                  data-shipsite-checkout
                  data-product={p.id}
                  href={`/api/pay/checkout?plan=${p.id}`}
                >
                  {fmt(t.checkoutContinue, p.name)}
                </a>
              </div>
            ))}
          </div>
          <p className="checkout-quiet">
            <a className="linklike" href="/refund-policy/">
              {t.checkoutRefundLink}
            </a>
          </p>
        </>
      )}
    </div>
  );
}
