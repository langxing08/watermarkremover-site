// Variant tool pages: the 11 per-generator watermark-removal routes and the
// metadata routes mount the site's real working tool on the page itself —
// the exact WatermarkEraser / MetadataReport component the home page uses,
// wrapped in that variant's article. A visitor who lands on
// /midjourney-watermark-remover/ runs the tool here, not only reads about it
// or follows a link away. The component is untouched: same props as
// SynthidRemoverPage passes, so behavior stays byte-identical with home.
// One preset exception (2026-12-18): the nano-banana page presets the
// entrance for its model's own mark — a short hint under the H1 and the
// authorized stamped sample leading the tool's sample presets. Still no
// fork: the shared component runs exactly as home runs it.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md, renderCopy } from "./md";
import { Prose } from "./GuidePage";
import WatermarkEraser, { EnginePrewarm, type ToolExample } from "./WatermarkEraser";
import MetadataReport from "./MetadataReport";
import { eraseExamples } from "../../lib/examples";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type GuideSection = { id: string; title: string; body?: string };
type GuideFaq = { question: string; answer: string };
type GuideCta = { label: string; href: string; primary?: boolean };

// The nano-banana route's tool-entrance preset (2026-12-18 change). This
// model bakes a visible stamp into every output, so its page presets the
// shared erase tool for that mark instead of mounting it bare: the tool's
// on-device auto-detect is pre-armed (it suggests the mark the moment a
// photo lands and re-runs before a start pressed with nothing marked), the
// sample presets under the tool keep the site's tuned masks, and the
// authorized stamped sample leads the row. WatermarkEraser is shared with
// home and untouched — the preset is what this page hands it and says about
// it, not a fork of the tool.
const NANO_BANANA_ROUTE = "/nano-banana-watermark-remover/";
// The one short line allowed between the H1 and the tool: the entrance
// sentence — what the preset locates (this model's stamp), where the rebuild
// runs (the visitor's browser), what the export keeps (original resolution;
// the canvas encoder writes no metadata), and that it needs no sign-up.
// Kept short so the input area still clears a 320x568 first screen.
const NANO_TOOL_HINT =
  "Auto-detect is preset for this model's visible stamp — rebuilt in your browser, exported at original resolution, no sign-up.";
// The authorized stamped sample the preset leads with: a repo-owned sample
// the tool's detector is documented as calibrated on. One press on its
// thumbnail under the tool loads it with its preset mask; the shared
// component owns the run and the export.
const NANO_SAMPLE_SRC = "/samples/desk-stamped.png";

// The nano page's sample presets: the authorized stamped samples with their
// tuned masks untouched, reordered so the calibrated sample leads the row.
// A src the base list does not carry degrades to the unchanged list.
function nanoSamplePresets(base: ToolExample[]): ToolExample[] {
  const head = base.filter((example) => example.src === NANO_SAMPLE_SRC);
  const rest = base.filter((example) => example.src !== NANO_SAMPLE_SRC);
  return [...head, ...rest];
}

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
  // The nano-banana page presets the tool entrance (the hint under the H1
  // and the sample presets below the tool); every other variant page renders
  // exactly as before, and the metadata pages never build an examples list.
  const nanoPreset = tool === "erase" && route.path === NANO_BANANA_ROUTE;
  const examples =
    tool === "erase"
      ? nanoPreset
        ? nanoSamplePresets(eraseExamples(t))
        : eraseExamples(t)
      : [];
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
              {nanoPreset ? (
                <p className="tool-hint" data-tool-hint="nano-banana-preset">
                  {NANO_TOOL_HINT}
                </p>
              ) : null}
            </div>
          </div>
          <div
            className="hero-tool"
            id="tool"
            translate="no"
            data-nano-preset={nanoPreset ? "auto-detect" : undefined}
          >
            {tool === "erase" ? (
              <>
                {/* Engine pre-init trigger (dead-click change): the erase
                    variant pages arm the shared idle engine warm-up
                    (lib/capability-runtime) on mount — idempotent with the
                    eraser's own mount call, so every entry coalesces into one
                    warm-up and the first press meets a warm engine. The
                    metadata pages stay out of it: they cannot run the erase
                    engine, and the shared runtime only pulls the model for
                    pages that can. */}
                <EnginePrewarm />
                <WatermarkEraser strings={t} variantPreset={route.path} examples={examples} />
              </>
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
