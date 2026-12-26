"use client";

import CompareSlider from "./CompareSlider";
import type { UiStrings } from "../../lib/ui-strings";
import "./tool-loop.css";

// The home page's real before/after, directly under the eraser toolcard:
// the same CC0 sample the upload box offers on the left, and on the right
// the clean copy this site's own on-device model produced for it (the mask
// is the sample's suggested rect in lib/examples.ts; the clean copy is
// regenerated with scripts/generate-sample-clean.mjs, which runs the built
// tool end to end and saves its download). "Try this sample" hands the desk
// photo to the toolcard above through the shipsite:erase-sample window
// event — the same loadExample path the eraser's sample chips use; the
// second action offers the prints sample from the same CC0 set. The slider
// is height-bounded in globals.css and the licence line sits BELOW it in
// normal flow, so the sample can never cover the credit text.
// Both sample files are REAL committed assets (commit-sample-assets): the
// CC0 desk photograph with the date stamp drawn dead centre, and the clean
// copy the on-device model produced for that exact file — the same file the
// upload box's sample chips and "Try this sample" hand to the eraser.
// CompareSlider upgrades each side to a <picture> whose srcset names the
// avif/webp derived sizes scripts/optimize-images.mjs generates at build
// time (lib/images.ts), so the built HTML references only files that exist:
// the committed originals as src, the generated variants as srcset.
const SAMPLE_DESK_SRC = "/samples/desk-stamped.png";
const SAMPLE_PRINTS_SRC = "/samples/prints-stamped.png";
const SAMPLE_CLEAN_SRC = "/images/sample-desk-clean.png";
const SAMPLE_EVENT = "shipsite:erase-sample";
// Full alt copy for the pair: the original's alt names the photo and its
// mark (the toolcard's example alt); the clean side needs its own sentence —
// the badge label alone would read "After" and describe nothing.
const SAMPLE_CLEAN_ALT =
  "The same desk photograph after the centre date stamp was removed — the clean copy this site's own on-device model produced";

export default function HomeSampleCompare({ strings: t }: { strings: UiStrings }) {
  const trySample = (src: string) => {
    window.dispatchEvent(new CustomEvent(SAMPLE_EVENT, { detail: { src } }));
    document
      .querySelector('[data-capability="erase-watermark"]')
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    // translate="no" (2026-12 anti-auto-translate): browser auto-translate
    // must not rewrite the sample buttons, the note or the licence credit;
    // the attribute inherits to the whole block and moves no style,
    // geometry or handler.
    <div className="home-compare" data-shipsite-sample-compare="" translate="no">
      <div className="home-compare-media">
        <figure className="home-compare-figure">
          <CompareSlider
            beforeSrc={SAMPLE_DESK_SRC}
            afterSrc={SAMPLE_CLEAN_SRC}
            beforeLabel={t.beforeLabel}
            afterLabel={t.compareCleanLabel}
            beforeAlt={t.exampleDeskAlt}
            afterAlt={SAMPLE_CLEAN_ALT}
            sliderLabel={t.compareSliderHint}
          />
        </figure>
        {/* The licence line lives in normal flow BELOW the height-bounded
            slider: the sample image can never grow over or under it at any
            viewport width. */}
        <p className="home-compare-credit">{t.homeSampleCredit}</p>
      </div>
      <div className="home-compare-side">
        <p className="home-compare-note">{t.homeCompareNote}</p>
        <div className="home-compare-actions">
          <button
            type="button"
            translate="no"
            className="btn-primary primary"
            data-shipsite-try-sample
            onClick={() => trySample(SAMPLE_DESK_SRC)}
          >
            {t.homeTrySample}
          </button>
          <button
            type="button"
            translate="no"
            className="btn-outline"
            data-shipsite-try-sample-prints
            onClick={() => trySample(SAMPLE_PRINTS_SRC)}
          >
            Try the prints sample
          </button>
        </div>
      </div>
    </div>
  );
}
