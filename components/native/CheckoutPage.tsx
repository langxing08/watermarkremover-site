"use client";

// Checkout — a quiet detail page: what a purchase covers and what it does
// not, with the way back to the pricing page and the tool. Choosing a plan
// lives on /pricing/, so every price is stated in one place.
//
// "use client" because this page owns the checkout funnel's "open the payment
// page" step: on mount it reports checkout_open through trackCheckoutOpen
// (lib/analytics.ts, the same pipeline as page_view), and the two unhappy
// entries — a checkout that came back with an error marker and one that
// asked for a sign-in — each add one more checkout_open carrying a short
// reason code read from this page's own URL. Rendering, prices and the flow
// itself are unchanged.
import { useEffect } from "react";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { uiStringsFor } from "../../lib/ui-strings";
import { trackCheckoutOpen } from "../../lib/analytics";
import { PLANS } from "../../site/lib/plans";
import type { NativeRouteProps } from "./registry";

type Cta = { label: string; href: string; primary?: boolean };
type Sec = { id: string; title?: string; body?: string };
type Faq = { question: string; answer: string };

// The offer this checkout load carries: the page itself names no chosen plan
// (choosing happens on /pricing/), so the plan context is the highlighted
// paid plan — Pro, the plan the paywall's buy button opens checkout for.
function featuredPaidPlanId(): string {
  const paid = PLANS.filter((plan) => plan.pricePerMonthUsd > 0);
  const featured = paid.find((plan) => plan.highlighted) ?? paid[0];
  return featured ? featured.id : "unknown";
}

// The two unhappy checkout entries, read off this page's own URL: a checkout
// the payment API could not open, and one that asked for a sign-in first,
// land back on this page carrying a query marker (a login/sign-in/auth
// flag, or an error/status/reason/checkout flag with a failure value).
// Short site codes only — a raw error message never becomes a reason. No
// marker, no branch event: a normal entry is recorded by the plain
// checkout_open on mount alone.
function checkoutOpenBranch(): "login_required" | "open_failed" | null {
  if (typeof window === "undefined") return null;
  const params = new URLSearchParams(window.location.search);
  for (const [rawKey, rawValue] of params) {
    const key = rawKey.toLowerCase();
    const value = rawValue.toLowerCase();
    if (/(login|signin|sign-in|auth)/.test(key)) return "login_required";
    const flagged =
      /(error|failed|failure)/.test(key) ||
      ((key === "status" || key === "reason" || key === "checkout") &&
        /(error|failed|failure|login|signin|auth)/.test(value));
    if (flagged) return /(login|signin|auth)/.test(value) ? "login_required" : "open_failed";
  }
  return null;
}

export default function CheckoutPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language ?? "en");
  const ctas = (content.ctas ?? []) as Cta[];
  const sections = (content.sections ?? []) as unknown as Sec[];
  const faq = (content.faq ?? []) as unknown as Faq[];

  useEffect(() => {
    // One checkout_open per page load (moment "checkout_load"): the site
    // is a static export — every navigation is a full page load — and
    // trackCheckoutOpen keeps a per-page-view record keyed by
    // moment|offer|reason, so StrictMode's double effect invocation, a
    // hydration replay or a re-render cannot send a second event. Direct
    // opens and CTA hops both mount this page, so both record the funnel
    // step; the error and login-required entries add one reasoned event
    // beside the plain one.
    const offer = featuredPaidPlanId();
    trackCheckoutOpen({ moment: "checkout_load", offer });
    const branch = checkoutOpenBranch();
    if (branch) trackCheckoutOpen({ moment: "checkout_load", offer, reason: branch });
  }, []);

  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main">
        <article>
          <div className="pagehead">
            <h1>{content.h1}</h1>
            <Md className="article-lede" text={content.heroText ?? ""} />
            {ctas.length ? (
              <div className="cta-row">
                {ctas.map((c) => (
                  <a key={c.label} className={c.primary ? "btn-primary" : "btn-outline"} href={c.href}>
                    {c.label}
                  </a>
                ))}
              </div>
            ) : null}
          </div>

          {sections.map((sec) => (
            <section className="section" id={sec.id} key={sec.id}>
              <div className="read">
                <h2>{sec.title}</h2>
                {sec.body ? <Md className="body-md" text={sec.body} /> : null}
              </div>
            </section>
          ))}

          {faq.length ? (
            <section className="section" id="checkout-faq">
              <h2>{t.faqTitleCheckout}</h2>
              <div className="faq-list faq-left">
                {faq.map((f) => (
                  <details className="faq-item" key={f.question}>
                    <summary>{f.question}</summary>
                    <div className="faq-answer">
                      <Md text={f.answer} />
                    </div>
                  </details>
                ))}
              </div>
            </section>
          ) : null}

          <section className="section contact-next" id="checkout-next">
            <div className="contact-next-card">
              <h2>{t.contactNextTitle}</h2>
              <p>{t.contactNextBody}</p>
              <a className="btn-primary" href="/">{t.contactNextCta}</a>
            </div>
          </section>
        </article>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
