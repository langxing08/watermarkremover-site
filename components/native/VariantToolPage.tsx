// Variant tool pages: the 11 per-generator watermark-removal routes and the
// metadata routes mount the site's real working tool on the page itself —
// the exact WatermarkEraser / MetadataReport component the home page uses,
// wrapped in that variant's article. A visitor who lands on
// /midjourney-watermark-remover/ runs the tool here, not only reads about it
// or follows a link away. The component is untouched: same props as
// SynthidRemoverPage passes, so behavior stays byte-identical with home.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md, renderCopy } from "./md";
import { Prose } from "./GuidePage";
import WatermarkEraser from "./WatermarkEraser";
import MetadataReport from "./MetadataReport";
import { eraseExamples } from "../../lib/examples";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type GuideSection = { id: string; title: string; body?: string };
type GuideFaq = { question: string; answer: string };
type GuideCta = { label: string; href: string; primary?: boolean };

export function EraseVariantPage(props: NativeRouteProps) {
  return <VariantToolArticle {...props} tool="erase" />;
}

export function MetadataToolPage(props: NativeRouteProps) {
  return <VariantToolArticle {...props} tool="metadata" />;
}

function VariantToolArticle({
  route,
  content,
  config,
  tool,
}: NativeRouteProps & { tool: "erase" | "metadata" }) {
  const t = uiStringsFor("en");
  const sections = (content.sections ?? []) as GuideSection[];
  const faq = (content.faq ?? []) as GuideFaq[];
  const ctas = (content.ctas ?? []) as GuideCta[];
  // The approved lede runs long; its first sentence stays above the tool and
  // the rest moves below it (moved, not cut — the page keeps its word target),
  // so the first screen is headline + one sentence + the working tool.
  const heroText = content.heroText ?? "";
  const cut = heroText.indexOf(". ");
  const heroLead = cut > 0 ? heroText.slice(0, cut + 1) : heroText;
  const heroRest = cut > 0 ? heroText.slice(cut + 2) : "";
  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
        <article className="doc">
          <div className="pagehead">
            <div className="read">
              <h1>{content.h1}</h1>
              {heroLead ? <p className="article-lede">{renderCopy(heroLead)}</p> : null}
            </div>
          </div>
          <div className="hero-tool" id="tool" translate="no">
            {tool === "erase" ? (
              <WatermarkEraser strings={t} variantPreset={route.path} examples={eraseExamples(t)} />
            ) : (
              <MetadataReport strings={t} />
            )}
          </div>
          {heroRest ? <p className="hero-rest">{renderCopy(heroRest)}</p> : null}
          <div className="doc-body">
            {sections.map((section) => (
              <section key={section.id} id={section.id} className="doc-section">
                <h2>{section.title}</h2>
                {section.body ? (
                  <div className="body-md">
                    <Prose text={section.body} />
                  </div>
                ) : null}
              </section>
            ))}
            {faq.length ? (
              <section className="doc-section">
                <h2>Frequently asked</h2>
                <div className="faq-list">
                  {faq.map((item) => (
                    <details key={item.question} className="faq-item">
                      <summary>{item.question}</summary>
                      <div className="body-md">
                        <Md text={item.answer} />
                      </div>
                    </details>
                  ))}
                </div>
              </section>
            ) : null}
            {ctas.length ? (
              <section className="doc-section guide-close" aria-label="Next step">
                <div className="actions guide-actions">
                  {ctas.map((cta) =>
                    cta.primary ? (
                      <a key={`${cta.href} ${cta.label}`} className="btn-primary" href={cta.href}>
                        {cta.label}
                      </a>
                    ) : (
                      <a key={`${cta.href} ${cta.label}`} className="btn-outline" href={cta.href}>
                        {cta.label}
                      </a>
                    )
                  )}
                </div>
              </section>
            ) : null}
          </div>
        </article>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
