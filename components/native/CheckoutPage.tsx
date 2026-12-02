// Checkout — opens when a paid plan is chosen. The approved copy explains
// what the purchase covers; the panel above it carries the executable
// payment buttons (the site launches free-first, so there is nothing to buy
// yet) and the refund link beside them.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { FACT_LINE } from "./fact-line";
import { CheckoutPanel } from "./CheckoutPanel";
import LastUpdated from "../site/LastUpdated";
import type { NativeRouteProps } from "./registry";

type Cta = { label: string; href: string; primary?: boolean };
type Sec = { id: string; title?: string; body?: string };

export default function CheckoutPage({ route, content, config }: NativeRouteProps) {
  const ctas = (content.ctas ?? []) as Cta[];
  const sections = (content.sections ?? []) as unknown as Sec[];
  const faq = content.faq ?? [];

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

        <section className="section">
          <CheckoutPanel language={config.language} />
          {/* the fact sheet's storage truth, word for word */}
          <Md className="body-md fact-note" text={FACT_LINE} />
        </section>

        {sections.map((sec) => (
          <section className="section" id={sec.id} key={sec.id}>
            <div className="read">
              <h2>{sec.title}</h2>
              {sec.body ? (
                <Md className="body-md" text={sec.body} />
              ) : null}
            </div>
          </section>
        ))}

        {faq.length ? (
          <section className="section">
            <div className="read">
              <div className="faq-list">
                {faq.map((q) => (
                  <details key={q.question} className="faq-item">
                    <summary>{q.question}</summary>
                    <Md className="body-md" text={q.answer} />
                  </details>
                ))}
              </div>
            </div>
          </section>
        ) : null}

        <LastUpdated content={content} />
        </article>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
