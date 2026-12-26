// SynthID page — the honest "what can and cannot be removed" page for the
// SynthID search intent, now carrying the site's real eraser in a tool area
// (2026-12-19 dead-click patrol; the route policy recorded in registry.tsx:
// a page whose copy promises in-browser cleaning never ships as a link to
// the home tool). The approved article keeps teaching what SynthID resists,
// and the closing CTA anchors to #tool instead of sending the ready reader
// through a full home-page reload.
//
// strat-2026-12-24-f9c50018 ("synthid remover" layout pass): the change's
// visitor requirements now sit around the unchanged tool — the page ships
// exactly one self canonical from its own markup, a short hint follows the
// H1, the answers render below the tool, and the shared real samples give
// the example a genuine photo the visitor can still edit; the eraser's own
// responsive rules keep the picker visible from a 320px phone to desktop.

import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import WatermarkEraser, { EnginePrewarm } from "./WatermarkEraser";
import { uiStringsFor } from "../../lib/ui-strings";
import { absoluteSiteUrl } from "../../lib/site-config";
import { eraseExamples } from "../../lib/examples";
import type { NativeRouteProps } from "./registry";

export default function SynthidRemoverPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor("en");

  // Exactly one self canonical (strat-2026-12-24-f9c50018). The shared
  // renderer owns <head> and stamps the route's own canonical there, so the
  // link renders from this page component's own markup instead of editing
  // shared files. The content JSON carries the page's single canonical
  // value; when it names this page (it must), it drives the link — and
  // because it then equals the renderer's head canonical, React 19 hoists
  // both into <head> and dedupes them into the one tag the document ships.
  // A value that does not name this page never widens the link: the self
  // URL stands, so the page can never carry a second, foreign canonical.
  const selfCanonicalHref = absoluteSiteUrl(route.canonical ?? route.path);
  const jsonCanonical = (content as unknown as { canonical?: unknown }).canonical;
  let canonicalHref = selfCanonicalHref;
  if (typeof jsonCanonical === "string" && jsonCanonical.trim()) {
    const wanted = jsonCanonical.trim();
    const candidate = wanted.startsWith("http://") || wanted.startsWith("https://")
      ? wanted
      : absoluteSiteUrl(wanted);
    if (candidate === selfCanonicalHref) canonicalHref = candidate;
  }

  return (
    <div className="page">
      {/* this page's one self canonical (see the note above) — rendered in
          this component's own markup, never by editing the shared renderer */}
      <link rel="canonical" href={canonicalHref} />
      <SiteHeader config={config} route={route} />
      <main id="main">
      <article>
        <div className="pagehead">
          <div className="read">
            <h1>{content.h1}</h1>
            {/* one short hint directly under the unchanged H1, in the
                page's own language: it points the ready reader at the tool
                this page mounts */}
            <p className="tool-hint">
              The remover is right below — drop a photo in to erase the visible
              marks and strip the EXIF, GPS and C2PA metadata in your browser.{" "}
              <a href="#tool">Jump to the tool</a>.
            </p>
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
            {/* strat-2026-12-24-f9c50018: the shared CC0 samples make the
                example real and still editable — pressing one loads the
                sample with its suggested mask and the visitor repaints
                freely; the eraser's responsive rules keep the picker
                visible and tappable from a 320×568 phone to desktop */}
            {/* Engine pre-init trigger (dead-click change): this page's mount
                arms the shared idle engine warm-up (lib/capability-runtime) —
                idempotent with the eraser's own mount call, so the schedules
                coalesce into one worker and one model download and the first
                press here meets a warm engine instead of a cold start. */}
            <EnginePrewarm />
            <WatermarkEraser
              strings={t}
              examples={eraseExamples(t)}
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
