// SynthID page — the honest "what can and cannot be removed" page for the
// SynthID search intent. Article hero with the approved copy and CTAs, the
// sections in content order, and the eraser in the hero so the first
// screen leads with the tool this page is about.

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import WatermarkEraser from "./WatermarkEraser";
import { Md } from "./md";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function SynthidRemoverPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor("en");

  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
      <article>
        <div className="pagehead">
          <div className="read">
            <h1>{content.h1}</h1>
            {content.heroText && (
              <Md text={content.heroText} className="lede article-lede" />
            )}
            {content.ctas && content.ctas.length > 0 && (
              <div className="cta-row">
                {content.ctas.map((c, i) => {
                  const variant = c.primary ? "primary" : "outline";
                  if (variant === "primary") {
                    return (
                      <a key={c.label ?? i} className="btn-primary" href={c.href ?? "/"}>
                        {c.label}
                      </a>
                    );
                  }
                  return (
                    <a key={c.label ?? i} className="btn-outline" href={c.href ?? "/"}>
                      {c.label}
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="hero-tool">
          <WatermarkEraser strings={t} />
        </div>

        {content.sections?.map((s) => {
          if (s.id === "what-works") {
            const two = (s.steps?.length ?? 0) === 2;
            return (
              <section className="section" id={s.id} key={s.id}>
                <div className="read">
                  <h2>{s.title}</h2>
                  {s.body && <Md text={s.body} className="body-md" />}
                </div>
                {s.steps && (
                  <ol className={two ? "steps two" : "steps"}>
                    {s.steps.map((st, i) => (
                      <li key={st.title ?? i}>
                        <span className="n" aria-hidden="true">
                          {i + 1}
                        </span>
                        <h3>{st.title}</h3>
                        {st.body ? <Md text={st.body} /> : null}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            );
          }
          if (s.id === "how-to-check") {
            return (
              <section className="section" id={s.id} key={s.id}>
                <div className="workprint">
                  <div>
                    <h2>{s.title}</h2>
                    {s.body && <Md text={s.body} className="body-md" />}
                  </div>
                  {s.image?.src && (
                    <img src={s.image.src} alt={s.image.alt ?? ""} loading="lazy" />
                  )}
                </div>
              </section>
            );
          }
          return (
            <section className="section" id={s.id} key={s.id}>
              <div className="read">
                <h2>{s.title}</h2>
                {s.body && <Md text={s.body} className="body-md" />}
              </div>
            </section>
          );
        })}

        {content.faq && content.faq.length > 0 && (
          <section className="section" id="questions">
            <div className="read">
              <h2>{t.faqTitle}</h2>
            </div>
            <div className="faq-list">
              {content.faq.map((qa, i) => (
                <details className="faq-item" key={qa.question ?? i}>
                      <summary>{qa.question}</summary>
                      {qa.answer ? <Md text={qa.answer} /> : null}
                    </details>
              ))}
            </div>
          </section>
        )}
      </article>
    </main>
      <SiteFooter config={config} />
    </div>
  );
}
