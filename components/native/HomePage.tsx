// Home — ported from the approved first-screen comp
// (.shipsite/plan/approved-drafts/home.html): hero + the eraser toolcard,
// then the approved copy's sections in its array order, with the metadata
// report as the page's second, quieter tool.

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import WatermarkEraser from "./WatermarkEraser";
import MetadataReport from "./MetadataReport";
import { Md } from "./md";
import LastUpdated from "../site/LastUpdated";
import { eraseExamples } from "../../lib/examples";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";


const caseMedia: ({ src: string; alt: string; caption: string } | null)[] = [
  { src: "/images/gallery-desk.png", alt: "Two photographers looking at the back of a camera in a dark studio", caption: "Photos you took yourself: the camera's own date stamp is often the only mark on them." },
  { src: "/images/gallery-prints.png", alt: "A film camera, developed strips and printed photographs lying on a desk", caption: "Prints and scans pick up corner marks and stamps; the eraser clears them in the browser." },
  { src: "/images/use-case-photo.png", alt: "Camera bodies and lenses on a studio table under softboxes", caption: "Product shots are made on clean sets like this, so a cleared tag rebuilds without a trace." },
  null,
];

export default function HomePage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor("en");
  // The approved lede is three sentences; the first stands above the tool,
  // the rest moves under the toolcard so the first screen stays one path.
  const heroText = content.heroText ?? "";
  const cut = heroText.indexOf(". ");
  const heroLead = cut > 0 ? heroText.slice(0, cut + 1) : heroText;
  const heroRest = cut > 0 ? heroText.slice(cut + 2) : "";
  const examples = eraseExamples(t);

  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="stage">
          <div className="hero">
            <h1>{content.h1}</h1>
            {heroLead && <Md text={heroLead} className="lede" />}
          </div>
          <WatermarkEraser strings={t} examples={examples} metadataHref="#tool" />
          {heroRest && <Md text={heroRest} className="hero-rest" />}
        </section>

        {content.sections?.map((s) => {
          if (s.id === "tool") {
            return (
              <section className="section" id={s.id} key={s.id}>
                <div className="read">
                  <h2>{s.title}</h2>
                  {s.body && <Md text={s.body} className="body-md" />}
                </div>
                <div className="secondary-tool">
                  <MetadataReport strings={t} />
                </div>
              </section>
            );
          }
          if (s.id === "how-it-works") {
            return (
              <section className="section" id="how-it-works" key={s.id}>
                <div className="workprint">
                  <div>
                    <h2>{s.title}</h2>
                    {s.body && <Md text={s.body} className="body-md" />}
                    {s.steps && (
                      <ol className="steps">
                        {s.steps.map((st, i) => (
                          <li key={st.title ?? i}>
                            <h3>{st.title}</h3>
                            {st.body ? <Md text={st.body} /> : null}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                  {s.image?.src && (
                    <img
                      src={s.image.src}
                      alt={s.image.alt ?? ""}
                      loading="lazy"
                    />
                  )}
                </div>
              </section>
            );
          }
          if (s.id === "use-cases") {
            return (
              <section className="section" id="use-cases" key={s.id}>
                <div className="read">
                  <h2>{s.title}</h2>
                  {s.body && <Md text={s.body} className="body-md" />}
                </div>
                <div className="cases">
                  {s.items?.map((it, i) => (
                    <div className="case" key={it.title ?? i}>
                      {caseMedia[i] ? (
                        <figure className="case-media">
                          <img src={caseMedia[i]!.src} alt={caseMedia[i]!.alt} loading="lazy" />
                          <figcaption>{caseMedia[i]!.caption}</figcaption>
                        </figure>
                      ) : null}
                      <h3>{it.title}</h3>
                      <Md text={it.body} />
                    </div>
                  ))}
                </div>
              </section>
            );
          }
          if (s.id === "faq") {
            return (
              <section className="section" id={s.id} key={s.id}>
                <div className="read">
                  <h2>{s.title}</h2>
                  {s.body && <Md text={s.body} className="body-md" />}
                </div>
                <div className="faq-list">
                  {content.faq?.map((qa, i) => (
                    <details className="faq-item" key={qa.question ?? i}>
                      <summary>{qa.question}</summary>
                      <Md text={qa.answer} />
                    </details>
                  ))}
                </div>
              </section>
            );
          }
          return (
            <section className="section" key={s.id}>
              <div className="read">
                <h2>{s.title}</h2>
                {s.body && <Md text={s.body} className="body-md" />}
              </div>
            </section>
          );
        })}
        <LastUpdated content={content} />
        {content.closing && (
          <section className="section guide-close" aria-label="Back to the tool">
            <div className="read">
              {content.closing.text && <p className="body-md">{content.closing.text}</p>}
              {content.closing.cta && (
                <p>
                  <a className="btn-primary" href={content.closing.cta.href}>
                    {content.closing.cta.label}
                  </a>
                </p>
              )}
            </div>
          </section>
        )}
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
