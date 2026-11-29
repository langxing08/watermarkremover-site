// KeywordPage — shared shell for the long-tail keyword pages the owner's SEO
// plan lists (generator removers, metadata removers, and the honest guides).
// A pagehead with the page's own h1 and lede, the tool the page is about
// (eraser or metadata report) when the content carries one, sections in
// content order, FAQ, and related pages. Guide pages (no "tool" field) render
// as an article with one CTA into the tool instead of an embed.

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import WatermarkEraser from "./WatermarkEraser";
import MetadataReport from "./MetadataReport";
import { Md } from "./md";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import type { PageContent, PageSection } from "../../lib/content";

type KeywordPageContent = PageContent & {
  tool?: "eraser" | "metadata";
  faqHeading?: string;
  related?: { label: string; href: string }[];
};

export default function KeywordPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor("en");
  const page = content as KeywordPageContent;
  const Tool = page.tool === "metadata" ? MetadataReport : WatermarkEraser;

  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
        <article>
          <div className="pagehead">
            <div className="read">
              {content.eyebrow && <p className="eyebrow">{content.eyebrow}</p>}
              <h1>{content.h1}</h1>
              {content.heroText && (
                <Md text={content.heroText} className="lede article-lede" />
              )}
              {content.ctas && content.ctas.length > 0 && (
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
              )}
            </div>
          </div>

          {page.tool && (
            <div className="hero-tool">
              <Tool strings={t} />
            </div>
          )}

          {content.sections?.map((s: PageSection) => (
            <section className="section" id={s.id} key={s.id}>
              <div className="read">
                <h2>{s.title}</h2>
                {s.body && <Md text={s.body} className="body-md" />}
              </div>
              {s.items && (
                <div className="profiles">
                  {s.items.map((item) => (
                    <article className="profile" key={item.title}>
                      <h3>{item.title}</h3>
                      <p>{item.body}</p>
                    </article>
                  ))}
                </div>
              )}
              {s.steps && (
                <ol className="steps">
                  {s.steps.map((st, i) => (
                    <li key={st.title ?? i}>
                      <span className="n" aria-hidden="true">
                        {i + 1}
                      </span>
                      <h3>{st.title}</h3>
                      <p>{st.body}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          ))}

          {content.faq && content.faq.length > 0 && (
            <section className="section" id="questions">
              <div className="read">
                <h2>{page.faqHeading ?? "Questions"}</h2>
              </div>
              <div className="faq-list">
                {content.faq.map((qa, i) => (
                  <details className="faq-item" key={qa.question ?? i}>
                    <summary>{qa.question}</summary>
                    <p>{qa.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}

          {page.related && page.related.length > 0 && (
            <section className="section" id="related">
              <div className="read">
                <h2>Keep reading</h2>
                <p className="body-md">
                  {page.related.map((r, i) => (
                    <span key={r.href}>
                      {i > 0 && " · "}
                      <a href={r.href}>{r.label}</a>
                    </span>
                  ))}
                </p>
              </div>
            </section>
          )}
        </article>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
