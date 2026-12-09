// Shared guide/article interior for the long-tail keyword pages (per-tool
// watermark guides, metadata explainers, platform AI-label pages): a reading
// document in the site's darkroom system that ends with the page's own call
// to action into the free tool. The tool itself lives on the home page; a
// guide teaches the task and hands the reader over.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md, renderCopy } from "./md";
import type { NativeRouteProps } from "./registry";

type GuideSectionImage = { src: string; alt: string; caption?: string; credit?: string };
type GuideSection = { id: string; title: string; body?: string; image?: GuideSectionImage };
type GuideFaq = { question: string; answer: string };
type GuideCta = { label: string; href: string; primary?: boolean };

// Section bodies may carry numbered steps as lines ("1. …"). Render those as
// a real ordered list instead of one collapsed paragraph; everything else
// goes through the shared markdown renderer (links, paragraphs).
// Exported for the variant tool pages, which render the same step lists.
export function Prose({ text }: { text: string }) {
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
  if (!lines.some((line) => /^\d+\./.test(line))) return <Md text={text} />;
  const blocks: Array<{ kind: "ol"; items: string[]; start: number } | { kind: "p"; text: string }> = [];
  for (const line of lines) {
    const m = line.match(/^(\d+)\.\s*(.*)$/);
    const last = blocks[blocks.length - 1];
    if (m) {
      if (last && last.kind === "ol") last.items.push(m[2]);
      else blocks.push({ kind: "ol", items: [m[2]], start: Number.parseInt(m[1], 10) });
    } else {
      blocks.push({ kind: "p", text: line });
    }
  }
  return (
    <>
      {blocks.map((block, i) =>
        block.kind === "ol" ? (
          <ol key={i} className="doc-list guide-steps" start={block.start}>
            {block.items.map((item, j) => (
              <li key={j}>{renderCopy(item)}</li>
            ))}
          </ol>
        ) : (
          <Md key={i} text={block.text} />
        )
      )}
    </>
  );
}

export default function GuidePage({ route, content, config }: NativeRouteProps) {
  const sections = (content.sections ?? []) as GuideSection[];
  const faq = (content.faq ?? []) as GuideFaq[];
  const ctas = (content.ctas ?? []) as GuideCta[];
  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
        <article className="doc">
          <div className="pagehead">
            <div className="read">
              <h1>{content.h1}</h1>
              {content.heroText ? <p className="article-lede">{renderCopy(content.heroText)}</p> : null}
            </div>
          </div>
          <div className="doc-body">
            {sections.map((section) => (
              <section key={section.id} id={section.id} className="doc-section">
                <h2>{section.title}</h2>
                {section.body ? (
                  <div className="body-md">
                    <Prose text={section.body} />
                  </div>
                ) : null}
                {section.image ? (
                  <figure className="doc-figure">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={section.image.src} alt={section.image.alt} loading="lazy" />
                    {section.image.caption || section.image.credit ? (
                      <figcaption>
                        {section.image.caption}
                        {section.image.credit ? <span className="doc-figure-credit">{section.image.credit}</span> : null}
                      </figcaption>
                    ) : null}
                  </figure>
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
