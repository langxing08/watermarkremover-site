// SynthID page — the honest "what can and cannot be removed" page for the
// SynthID search intent, now carrying the site's real eraser in a tool area
// (2026-12-19 dead-click patrol; the route policy recorded in registry.tsx:
// a page whose copy promises in-browser cleaning never ships as a link to
// the home tool). The approved article keeps teaching what SynthID resists,
// and the closing CTA anchors to #tool instead of sending the ready reader
// through a full home-page reload.

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import WatermarkEraser from "./WatermarkEraser";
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

        {/* The tool area (2026-12-19 dead-click patrol): the hero copy
            promises in-browser cleaning, so the page mounts the site's real
            eraser here instead of only linking to the home tool — every
            control answers a press (the primary is never greyed or blocked
            on a readable photo, an engine that is still loading reports its
            stage, and only a corrupt or unsupported file is refused). The
            approved article below keeps teaching what SynthID resists. */}
        <section className="section" id="tool">
          <div className="read">
            <WatermarkEraser
              strings={t}
              variantPreset="synthid-remover"
              metadataHref="/remove-metadata-from-photo/"
            />
          </div>
        </section>

        {content.sections?.map((s) => {
          if (s.steps) {
            const two = s.steps.length === 2;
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
              {content.closing?.text ? <p className="body-md">{content.closing.text}</p> : null}
              <div className="cta-row">
                {/* the home hand-off ("/") now anchors to this page's own
                    #tool: a plain in-page anchor answers the click before
                    hydration and puts the ready reader one press from the
                    picker — no full home-page reload in between */}
                {content.ctas.map((c, i) => (
                  <a
                    key={c.label ?? i}
                    className={c.primary ? "btn-primary" : "btn-outline"}
                    href={c.href === "/" ? "#tool" : c.href ?? "/"}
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
