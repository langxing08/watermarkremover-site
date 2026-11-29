// Pricing — the conventional pricing page: plan cards under a billing toggle
// (monthly opens, per the contract's price_display), the recommended tier
// marked, one comparison table with its checked date, the billing FAQ. All
// copy renders from content/pricing.json in its section order; the four
// checkout ctas carry the platform's data-shipsite-checkout links.
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { BillingToggle } from "./BillingToggle";
import { uiStringsFor, fmt } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type Cta = { label: string; href: string; primary?: boolean; action?: string; product?: string };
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

function checkoutHref(product: string) {
  return `/api/pay/checkout?plan=${encodeURIComponent(product)}`;
}

function isoToShown(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export default function PricingPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language ?? "en");
  const ctas = (content.ctas ?? []) as Cta[];
  const freeCta = ctas.find((c) => c.action !== "checkout");
  const startCtas = new Map(
    ctas.filter((c) => c.action === "checkout" && c.product).map((c) => [c.product as string, c]),
  );
  const sections = (content.sections ?? []) as unknown as Sec[];
  const faq = content.faq ?? [];
  const plans = sections.find((s) => s.id === "plans");
  const itemBody = (title: string) =>
    (plans?.items ?? []).find((i) => i.title === title)?.body;

  function PlanCard(props: {
    name: string;
    big: string;
    unit?: string;
    sub?: ReactNode;
    body?: string;
    popular?: boolean;
    cta?: Cta;
    ctaClass: string;
  }) {
    const cta = props.cta;
    const isCheckout = cta?.action === "checkout" && !!cta.product;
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
            className={props.ctaClass}
            href={isCheckout ? checkoutHref(cta.product as string) : cta.href}
            {...(isCheckout ? { "data-shipsite-checkout": true, "data-product": cta.product } : {})}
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
      ctaClass="btn-outline"
    />
  );

  const monthly = (
    <div className="plans-grid">
      {freeCard}
      <PlanCard
        name="Pro"
        big="$6"
        popular
        sub={
          <>
            <s>$12</s> {fmt(t.priceThen, "$12")} · {t.firstMonthNote}
          </>
        }
        body={itemBody("Pro")}
        cta={startCtas.get("pro")}
        ctaClass="btn-primary"
      />
      <PlanCard
        name="Studio"
        big="$29"
        unit={t.perMonth}
        body={itemBody("Studio")}
        cta={startCtas.get("studio")}
        ctaClass="btn-outline"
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
        cta={startCtas.get("pro-annual")}
        ctaClass="btn-outline"
      />
      <PlanCard
        name="Studio"
        big="$24"
        unit={t.perMonth}
        sub={
          <>
            about — {fmt(t.priceBilledYearly, "$290")} · {fmt(t.saveLine, 17)}
          </>
        }
        body={itemBody("Studio yearly")}
        cta={startCtas.get("studio-annual")}
        ctaClass="btn-outline"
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
