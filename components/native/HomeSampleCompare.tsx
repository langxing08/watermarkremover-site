"use client";

import CompareSlider from "./CompareSlider";
import type { UiStrings } from "../../lib/ui-strings";
import "./tool-loop.css";

// The home page's real before/after, directly under the eraser toolcard:
// the same CC0 sample the upload box offers on the left, and on the right
// the clean copy this site's own on-device model produced for it (the mask
// is the sample's suggested rect in lib/examples.ts; the clean copy is
// regenerated with scripts/generate-sample-clean.mjs, which runs the built
// tool end to end and saves its download). "Try this sample" hands the
// photo to the toolcard above through the shipsite:erase-sample window
// event — the same loadExample path the sample chips use.
const SAMPLE_SRC = "/samples/desk-stamped.png";
const SAMPLE_CLEAN_SRC = "/images/sample-desk-clean.png";
const SAMPLE_EVENT = "shipsite:erase-sample";

export default function HomeSampleCompare({ strings: t }: { strings: UiStrings }) {
  const trySample = () => {
    window.dispatchEvent(new CustomEvent(SAMPLE_EVENT, { detail: { src: SAMPLE_SRC } }));
    document
      .querySelector('[data-capability="erase-watermark"]')
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return (
    <div className="home-compare" data-shipsite-sample-compare="">
      <figure className="home-compare-media">
        <CompareSlider
          beforeSrc={SAMPLE_SRC}
          afterSrc={SAMPLE_CLEAN_SRC}
          beforeLabel={t.beforeLabel}
          afterLabel={t.compareCleanLabel}
          beforeAlt={t.exampleDeskAlt}
          afterAlt={t.afterLabel}
          sliderLabel={t.compareSliderHint}
        />
        <figcaption className="home-compare-credit">{t.homeSampleCredit}</figcaption>
      </figure>
      <div className="home-compare-side">
        <p className="home-compare-note">{t.homeCompareNote}</p>
        <button type="button" className="btn-primary primary" data-shipsite-try-sample onClick={trySample}>
          {t.homeTrySample}
        </button>
      </div>
    </div>
  );
}
