// Home — hero + the eraser toolcard, then the approved copy's sections in
// its array order. The #tool section below the hero hosts the site's second
// real tool, the metadata report, as the quieter secondary toolcard; the
// eraser's cleared-copy hands off to it on this page (metadataHref="#tool").

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import WatermarkEraser from "./WatermarkEraser";
import MetadataReport from "./MetadataReport";
import HomeSampleCompare from "./HomeSampleCompare";
import LastUpdated from "../site/LastUpdated";
import { Md } from "./md";
import { eraseExamples } from "../../lib/examples";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";


// Card images align positionally with the use-cases items in content/home.json:
// each card's photo, lead (figcaption), title and body must tell the same story.
const caseMedia: ({ src: string; alt: string; caption: string } | null)[] = [
  { src: "/images/gallery-desk.png", alt: "Two photographers looking at the back of a camera in a dark studio", caption: "Photos you took yourself: the camera's own date stamp is often the only mark on them." },
  { src: "/images/use-case-photo.png", alt: "Camera bodies and lenses on a studio table under softboxes", caption: "Product shots are made on clean sets like this, so a cleared tag rebuilds without a trace." },
  { src: "/images/gallery-ai-tag.png", alt: "A hand-coloured vintage street photograph carrying a small round synthetic AI badge in its bottom-left corner", caption: "AI images carry their maker's tag in a corner like this — if the picture is yours, one brush over it clears the frame." },
  { src: "/images/gallery-print-shop.png", alt: "A large-format printer running a wide print in a print production hall", caption: "A large print or a client handoff needs every pixel, so clear the mark before the file leaves your desk." },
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
          <HomeSampleCompare strings={t} />
          {heroRest && <Md text={heroRest} className="hero-rest" />}
        </section>

        {content.sections?.map((s) => {
          if (s.id === "tool") {
            return (
              <section className="section" id={s.id} key={s.id}>
                {(s.title || s.body) && (
                  <div className="read">
                    <h2>{s.title}</h2>
                    {s.body && <Md text={s.body} className="body-md" />}
                  </div>
                )}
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
                  <div className="centered-head">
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
                      ) : (
                        /* no photo for this card: one inline single-stroke icon
                           in the site's amber — no raster assets */
                        <figure className="case-media case-media-fallback" aria-hidden="true">
                          <svg viewBox="0 0 64 48" focusable="false">
                            <rect x="4" y="4" width="40" height="30" rx="3" fill="none" stroke="currentColor" strokeWidth="2.5" />
                            <rect x="20" y="13" width="40" height="31" rx="3" fill="var(--surface-2)" stroke="currentColor" strokeWidth="2.5" />
                            <path d="M27 37l7-7 5 4 6-6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        </figure>
                      )}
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

        <div className="read">
          <LastUpdated content={content} />
        </div>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
