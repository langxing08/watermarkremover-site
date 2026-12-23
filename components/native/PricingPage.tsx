"use client";

// Pricing — the conventional pricing page: plan cards under a billing toggle
// (monthly opens, per the contract's price_display), the recommended tier
// marked, one comparison table with its checked date, the billing FAQ. All
// copy renders from content/pricing.json in its section order. Sales are
// open again (owner's 12-20 Waffo ticket): every paid tier renders its buy
// button straight to /api/pay/checkout?plan=<tier> — pro, pro-annual,
// studio, studio-annual, the same four ids site/lib/plans.ts and the
// /api/pay/status catalog sell — so the page always carries a real buy
// entry for each paid plan.
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { BillingToggle } from "./BillingToggle";
import { uiStringsFor } from "../../lib/ui-strings";
import { fmt } from "./fmt";
import { trackPurchaseClick } from "../../lib/analytics";
import type { NativeRouteProps } from "./registry";

type Cta = { label: string; href: string; primary?: boolean; action?: string; product?: string };
// The four sellable tier ids, matching site/lib/plans.ts and /api/pay/status.
type PaidTier = "pro" | "pro-annual" | "studio" | "studio-annual";
type Sec = {
  id: string;
  title?: string;
  body?: string;
  items?: { title: string; body?: string }[];
  table?: {
    caption?: string;
    columns?: string[];
    rows?: { cells: string[]; recordKey?: string; sourceUrl?: string }[];
    lastCheckedAt?: string;
  };
};

function isoToShown(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language ?? "en");
  const ctas = (content.ctas ?? []) as Cta[];
  const freeCta = ctas.find((c) => c.action !== "checkout");
  const sections = (content.sections ?? []) as unknown as Sec[];
  const faq = content.faq ?? [];
  const plans = sections.find((s) => s.id === "plans");
  const itemBody = (title: string) =>
    (plans?.items ?? []).find((i) => i.title === title)?.body;

  // Each paid card's checkout CTA: straight to that tier's checkout at
  // /api/pay/checkout?plan=<tier> — pro, pro-annual, studio, studio-annual,
  // the ids the plans directory and the /api/pay/status catalog sell.
  // content/pricing.json may still carry explicit checkout entries
  // (action: "checkout", product set to the same tier id); they win.
  const checkoutCta = (tier: PaidTier): Cta => {
    const explicit = ctas.find(
      (c) => c.action === "checkout" && c.product === tier
    );
    if (explicit) return explicit;
    return {
      label: tier === "pro" || tier === "pro-annual" ? "Get Pro" : "Get Studio",
      href: `/api/pay/checkout?plan=${tier}`,
    };
  };

  function PlanCard(props: {
    name: string;
    big: string;
    unit?: string;
    sub?: ReactNode;
    body?: string;
    popular?: boolean;
    cta?: Cta;
    ctaClass?: string;
    /** The card's tier when its CTA buys one (absent on the free card). */
    tier?: PaidTier;
  }) {
    const cta = props.cta;
    const tier = props.tier;
    return (
      <article className={props.popular ? "plan popular" : "plan"}>
        {props.popular ? <span className="plan-flag">{t.planPopular}</span> : null}
        <h3 className="plan-title">
          <span className="plan-name">{props.name}</span>
          <span className="plan-price">
            <span className="big">{props.big}</span>
            {props.unit ? <span className="unit">{props.unit}</span> : null}
          </span>
        </h3>
        {props.sub ? <p className="plan-sub">{props.sub}</p> : null}
        {props.body ? (
          <Md className="plan-body" text={props.body} />
        ) : null}
        {cta ? (
          <a
            className={props.ctaClass ?? "btn-primary"}
            href={cta.href}
            onClick={tier ? () => trackPurchaseClick({ moment: "pricing", offer: cta.product ?? tier }) : undefined}
          >
            {cta.label}
          </a>
        ) : null}
      </article>
    );
  }

  const freeCard = (
    <PlanCard
      name="Free"
      big="$0"
      sub={null}
      body={itemBody("Free")}
      cta={freeCta}
      ctaClass="btn-primary"
    />
  );

  const monthly = (
    <div className="plans-grid">
      {freeCard}
      <PlanCard
        name="Pro"
        big="$12"
        unit={t.perMonth}
        popular
        sub="$6 first month for new customers"
        body={itemBody("Pro")}
        tier="pro"
        cta={checkoutCta("pro")}
      />
      <PlanCard
        name="Studio"
        big="$29"
        unit={t.perMonth}
        body={itemBody("Studio")}
        tier="studio"
        cta={checkoutCta("studio")}
      />
    </div>
  );

  const yearly = (
    <div className="plans-grid">
      {freeCard}
      <PlanCard
        name="Pro"
        big="$10"
        unit={t.perMonth}
        sub={
          <>
            {fmt(t.priceBilledYearly, "$120")} · {fmt(t.saveLine, 17)}
          </>
        }
        body={itemBody("Pro yearly")}
        tier="pro-annual"
        cta={checkoutCta("pro-annual")}
      />
      <PlanCard
        name="Studio"
        big="$24"
        unit={t.perMonth}
        sub={
          <>
            {fmt(t.priceBilledYearly, "$290")} · {fmt(t.saveLine, 17)}
          </>
        }
        body={itemBody("Studio yearly")}
        tier="studio-annual"
        cta={checkoutCta("studio-annual")}
      />
    </div>
  );

  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main">
        <div className="pagehead">
          <h1>{content.h1}</h1>
          <Md className="article-lede" text={content.heroText ?? ""} />
        </div>

        {sections.map((sec) => {
          if (sec.id === "plans") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? (
                  <Md className="section-body" text={sec.body} />
                ) : null}
                <BillingToggle language={config.language} monthly={monthly} yearly={yearly} />
              </section>
            );
          }
          if (sec.id === "comparison") {
            const tbl = sec.table;
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? (
                  <Md className="section-body" text={sec.body} />
                ) : null}
                {tbl ? (
                  <>
                    <div className="dtable-wrap">
                      <table className="dtable">
                        {tbl.caption ? <caption>{tbl.caption}</caption> : null}
                        <thead>
                          <tr>
                            <th scope="col">
                              <span className="sr-only">What</span>
                            </th>
                            {(tbl.columns ?? []).map((c) => (
                              <th key={c} scope="col">
                                {c}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {(tbl.rows ?? []).map((row, i) => (
                            <tr key={row.recordKey ?? i}>
                              <th scope="row">{row.cells[0]}</th>
                              {row.cells.slice(1).map((cell, j) => (
                                <td key={j}>{cell}</td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {tbl.lastCheckedAt ? (
                      <p className="table-note">{fmt(t.tableChecked, isoToShown(tbl.lastCheckedAt))}</p>
                    ) : null}
                  </>
                ) : null}
              </section>
            );
          }
          if (sec.id === "faq") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <div className="read">
                  <h2>{sec.title}</h2>
                  {sec.body ? (
                    <Md className="section-body" text={sec.body} />
                  ) : null}
                  <div className="faq-list">
                    {faq.map((q) => (
                      <details key={q.question}>
                        <summary>{q.question}</summary>
                        <Md className="body-md" text={q.answer} />
                      </details>
                    ))}
                  </div>
                </div>
              </section>
            );
          }
          return null;
        })}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
