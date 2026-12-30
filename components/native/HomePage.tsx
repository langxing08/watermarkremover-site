"use client";

// Home — hero + the one tool card, then the approved copy's sections in its
// array order. The card is the page's #tool anchor and the eraser is its one
// job, one upload box (owner call 2026-12: the metadata check lives on its
// own page /remove-metadata-from-photo/, reached from the quiet entry line
// under the card and from the eraser's cleared-copy hand-off).
//
// Client component so the hero title and the use-case cards can carry real
// click behavior: Clarity's recording (2026-12) shows a visitor clicking the
// title — which reads as clickable — and leaving when nothing happened.
// Clickable-looking home elements now smooth-scroll to the #tool card; pure
// display elements carry no clickable styling.

import { useCallback } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import HomeToolCard from "./HomeToolCard";
import HomeSampleCompare from "./HomeSampleCompare";
import { Md } from "./md";
import { eraseExamples } from "../../lib/examples";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";


// Card images align positionally with the use-cases items in content/home.json:
// each card's photo, lead (figcaption), title and body must tell the same story.
const caseMedia: ({ src: string; alt: string; caption: ReactNode } | null)[] = [
  { src: "/images/gallery-desk.png", alt: "Two photographers looking at the back of a camera in a dark studio", caption: "Photos you took yourself: the camera's own date stamp is often the only mark on them." },
  { src: "/images/use-case-photo.png", alt: "Camera bodies and lenses on a studio table under softboxes", caption: "Product shots are made on clean sets like this, so a cleared tag rebuilds without a trace." },
  { src: "/images/gallery-ai-tag.png", alt: "A hand-coloured vintage street photograph carrying a small round synthetic AI badge in its bottom-left corner", caption: "AI images carry their maker's tag in a corner like this — if the picture is yours, one brush over it clears the frame." },
  {
    src: "/images/gallery-print-shop.png",
    alt: "An HP Latex large-format printer running in a print production hall",
    caption: (
      <>
        A large print or a client handoff needs every pixel, so clear the mark
        before the file leaves your desk. Photo:{" "}
        <a href="https://commons.wikimedia.org/wiki/User:Smokeonthewater">Smokeonthewater</a>{" "}
        on{" "}
        <a href="https://commons.wikimedia.org/wiki/File:HP_Latex_3800_Jumbo_Printer.jpg">Wikimedia Commons</a>,
        CC BY-SA 4.0.
      </>
    ),
  },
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
  // One behavior for every clickable-looking home element (Clarity dead-click,
  // 2026-12: the title read as clickable but did nothing, and the visitor
  // left): a click smooth-scrolls to the tool card (#tool), desktop and mobile
  // alike. A click on a real link or control inside a card (photo credits,
  // guide links) keeps its own navigation and never triggers the scroll.
  const scrollToTool = useCallback(() => {
    document.getElementById("tool")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);
  const onTitleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLHeadingElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      scrollToTool();
    },
    [scrollToTool],
  );
  const onCardClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest("a, button, summary, input, label")) return;
      scrollToTool();
    },
    [scrollToTool],
  );
  // Keyboard twin of the card click: Enter or Space on the focused card
  // scrolls to the tool, exactly like the title. A key press aimed at a real
  // control inside the card (a credit link) keeps its own behavior.
  const onCardKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if ((event.target as HTMLElement).closest("a, button, summary, input, label")) return;
      event.preventDefault();
      scrollToTool();
    },
    [scrollToTool],
  );
  // Restored hero polish (12-07): the free trust line and the approved CTA
  // pair sit under the lede; the hero keeps its stacked top/bottom order.
  const freeLine = (content as { freeLine?: string }).freeLine ?? "";
  const ctas =
    (content as { ctas?: { label: string; href: string; primary?: boolean }[] }).ctas ?? [];

  return (
    <div className="page">
      <SiteHeader config={config} route={route} />
      <main id="main">
        <section className="stage">
          <div className="hero">
            {/* The title reads as clickable (Clarity dead-click, 2026-12):
                it now really acts — click, Enter or Space smooth-scroll to
                the tool card below (#tool). The text is wrapped in a native
                anchor to the same #tool target, so the click also answers
                inside the pre-hydration window, where only native elements
                respond (the same deference the click guard gives buttons):
                before hydration the browser jumps to #tool; after hydration
                the anchor defers to the smooth scroll. The anchor is the
                title's single keyboard stop, so tabIndex comes off the h1. */}
            <h1
              className="hero-title-action"
              onClick={scrollToTool}
              onKeyDown={onTitleKeyDown}
            >
              <a className="hero-title-link" href="#tool" onClick={(e) => e.preventDefault()}>
                {content.h1}
              </a>
            </h1>
            {/* One-sentence short hint directly after the H1 (the lede's
                first sentence); the rest of the approved lede renders under
                the toolcard so the first screen stays one path. */}
            {heroLead && <Md text={heroLead} className="lede" />}
            {/* 320×568 contract: on the smallest QA viewport (and any short
                window) the hero compacts — title scale, tighter rhythm — so
                the upload box inside the #tool card below stays on the first
                screen; desktop keeps the full hero untouched. Scoped to the
                home stage's own classes so no other page is affected. */}
            <style>{`
@media (max-width: 360px), (max-height: 600px) {
  .stage .hero-title-action { font-size: 1.75rem; line-height: 1.15; }
  .stage .hero .lede { margin: 10px 0; }
  .stage .hero .free-line { margin: 6px 0; }
  .stage .cta-row { gap: 8px; flex-wrap: wrap; }
}
`}</style>
            {freeLine && (
              <p className="free-line">
                <span className="stroke" aria-hidden="true" />
                {freeLine}
              </p>
            )}
            {ctas.length > 0 && (
              <div className="cta-row">
                {ctas.map((c) => (
                  <a
                    key={c.href}
                    className={c.primary ? "btn-primary primary" : "btn-outline"}
                    href={c.href}
                  >
                    {c.label}
                  </a>
                ))}
              </div>
            )}
          </div>
          <HomeToolCard strings={t} examples={examples} />
          <p className="meta-entry">
            <a href="/remove-metadata-from-photo/">{t.homeMetaLink}</a>
          </p>
          <HomeSampleCompare strings={t} />
          {heroRest && <Md text={heroRest} className="hero-rest" />}
        </section>

        {/* Every content section — including the FAQ answers — renders
            BELOW the #tool card above, per the home visibility contract:
            the tool is the first screen, the answers come after it. */}
        {content.sections?.map((s) => {
          if (s.id === "how-it-works") {
            return (
              <section className="section" id="how-it-works" key={s.id}>
                <div className="read">
                  <h2>{s.title}</h2>
                  {s.body && <Md text={s.body} className="body-md" />}
                </div>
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
                    <div
                      className="case case-action"
                      key={it.title ?? i}
                      tabIndex={0}
                      onClick={onCardClick}
                      onKeyDown={onCardKeyDown}
                    >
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

      </main>
      <SiteFooter config={config} />
    </div>
  );
}
