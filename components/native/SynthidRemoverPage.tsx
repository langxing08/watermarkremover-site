// SynthID page — the honest "what can and cannot be removed" page for the
// SynthID search intent. Article hero with the approved copy and CTAs, the
// sections in content order, and the eraser in the hero so the first
// screen leads with the tool this page is about.

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import WatermarkEraser from "./WatermarkEraser";
import MetadataReport from "./MetadataReport";
import { Md } from "./md";
import { eraseExamples } from "../../lib/examples";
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
          </div>
        </div>

        <div className="hero-tool" id="tool">
          {/* The erase card and the metadata report share the hero, the same
              composition as the home tool group: the page's copy tells the
              visitor to erase the stamp and then check the file with the
              metadata report, so the report tool sits directly at its foot. */}
          <WatermarkEraser strings={t} examples={eraseExamples(t)} metadataHref="#tool" />
          <MetadataReport strings={t} />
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

        {content.ctas && content.ctas.length > 0 && (
          <section className="section guide-close" aria-label="Next step">
            <div className="read">
              <div className="cta-row">
                {content.ctas.map((c, i) => (
                  <a
                    key={c.label ?? i}
                    className={c.primary ? "btn-primary" : "btn-outline"}
                    href={c.href ?? "/"}
                  >
                    {c.label}
                  </a>
                ))}
              </div>
            </div>
          </section>
        )}
      </article>
    </main>
      <SiteFooter config={config} />
    </div>
  );
}
