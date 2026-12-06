// Home — hero + the one tool card, then the approved copy's sections in its
// array order. The card is the page's #tool anchor and the eraser is its one
// job, one upload box (owner call 2026-12: the metadata check lives on its
// own page /remove-metadata-from-photo/, reached from the quiet entry line
// under the card and from the eraser's cleared-copy hand-off).

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import HomeToolCard from "./HomeToolCard";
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
          <HomeToolCard strings={t} examples={examples} />
          <p className="meta-entry">
            <a href="/remove-metadata-from-photo/">{t.homeMetaLink}</a>
          </p>
          <HomeSampleCompare strings={t} />
          {heroRest && <Md text={heroRest} className="hero-rest" />}
        </section>

        {content.sections?.map((s) => {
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
                          <figcaption>
                            {caseMedia[i]!.caption}
                            {i === 3 && (
                              <span className="photo-credit">
                                Photo:{" "}
                                <a href="https://commons.wikimedia.org/wiki/File:HP_Latex_3800_Jumbo_Printer.jpg">
                                  Smokeonthewater / Wikimedia Commons
                                </a>
                                ,{" "}
                                <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>
                                , cropped and downscaled for this page.
                              </span>
                            )}
                          </figcaption>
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

        {content.closing?.text || content.closing?.cta ? (
          <section className="section guide-close" aria-label="Next step">
            <div className="read">
              {content.closing.text ? <p>{content.closing.text}</p> : null}
              {content.closing.cta ? (
                <a className="btn-primary primary" href={content.closing.cta.href}>
                  {content.closing.cta.label}
                </a>
              ) : null}
            </div>
          </section>
        ) : null}

        <div className="read">
          <LastUpdated content={content} />
        </div>
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
