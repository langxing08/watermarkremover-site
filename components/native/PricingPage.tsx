"use client";

// Pricing — the conventional pricing page: plan cards under a billing toggle
// (monthly opens, per the contract's price_display), the recommended tier
// marked, one comparison table with its checked date, the billing FAQ. All
// copy renders from content/pricing.json in its section order. The site
// launches free-first: paid cards show a Coming soon note until the payment
// backend reports itself ready (/api/pay/status) — only then do the Get Pro /
// Get Studio checkout links render, so the page never carries a
// /api/pay/checkout link that would answer 503 while billing is unwired. The
// status is fetched on the client and defaults to not ready, so neither the
// static render nor the first paint flashes a dead link.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { BillingToggle } from "./BillingToggle";
import { uiStringsFor } from "../../lib/ui-strings";
import { fmt } from "./fmt";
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

// The /api/pay/status payload as this page reads it. Every field is optional
// on purpose: anything missing — or a failed fetch — means "not ready".
type PayStatus = {
  ready?: boolean;
  keysBound?: boolean;
  products?: unknown[];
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

  // Payment readiness, learned on the client. Not ready is the default (and
  // the static export's only state), so neither the served HTML nor the first
  // paint ever contains a /api/pay/checkout link that would answer 503 while
  // billing is unwired. Only a report of ready with keys bound and at least
  // one product turns the paid cards' buttons into real checkout links; a
  // failed or partial answer keeps Coming soon.
  const [payReady, setPayReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/pay/status", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<PayStatus>) : null))
      .then((status: PayStatus | null) => {
        if (cancelled || !status) return;
        const products = Array.isArray(status.products) ? status.products : [];
        setPayReady(
          status.ready === true && status.keysBound === true && products.length > 0
        );
      })
      .catch(() => {
        /* status unreachable — the cards stay on Coming soon */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Each paid card's checkout CTA. content/pricing.json may carry explicit
  // checkout entries (action: "checkout", product "pro" / "pro-yearly" / …);
  // they win when present, otherwise the canonical plan links are built here.
  // PlanCard only renders them once payReady is true — until then the same
  // slot shows the Coming soon chip.
  const checkoutCta = (
    product: "pro" | "studio",
    cycle: "monthly" | "yearly"
  ): Cta | undefined => {
    const checkoutCtas = ctas.filter((c) => c.action === "checkout");
    const explicit =
      checkoutCtas.find((c) => c.product === `${product}-${cycle}`) ??
      checkoutCtas.find((c) => c.product === product && cycle === "monthly");
    if (explicit) return explicit;
    return {
      label: product === "pro" ? "Get Pro" : "Get Studio",
      href:
        cycle === "yearly"
          ? `/api/pay/checkout?plan=${product}&cycle=yearly`
          : `/api/pay/checkout?plan=${product}`,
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
    soon?: boolean;
    /** Paid card: its checkout link waits for /api/pay/status to say ready. */
    paid?: boolean;
  }) {
    const cta = props.cta;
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
          props.paid && !payReady ? (
            // Paid card before /api/pay/status says ready: the Coming soon
            // chip takes the button's slot — nothing points at checkout.
            <span className="plan-soon">{t.comingSoon}</span>
          ) : (
            <a className={props.ctaClass ?? "btn-primary"} href={cta.href}>
              {cta.label}
            </a>
          )
        ) : props.soon ? (
          <span className="plan-soon">{t.comingSoon}</span>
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
        big="$6"
        popular
        body={itemBody("Pro")}
        cta={checkoutCta("pro", "monthly")}
        paid
        soon
      />
      <PlanCard
        name="Studio"
        big="$29"
        unit={t.perMonth}
        body={itemBody("Studio")}
        cta={checkoutCta("studio", "monthly")}
        paid
        soon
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
        cta={checkoutCta("pro", "yearly")}
        paid
        soon
      />
      <PlanCard
        name="Studio"
        big="$29"
        unit={t.perMonth}
        sub={
          <>
            {fmt(t.priceBilledYearly, "$290")} · {fmt(t.saveLine, 17)}
          </>
        }
        body={itemBody("Studio yearly")}
        cta={checkoutCta("studio", "yearly")}
        paid
        soon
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
