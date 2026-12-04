"use client";

// The owner's analytics tags, rendered on the production build only.
//
// Ids live in lib/site-config.json "analyticsTags" (Shipsite keeps that
// current from the owner's settings), never hard-coded here and never read
// from the environment: a later id change needs no code change. A preview
// build (NEXT_PUBLIC_BUILD_ENV !== "production") loads nothing.
//
// The vendor bootstraps are ordinary code in the effect, never script text;
// every script src comes from the config or is one of the vendor endpoints
// below. Nothing else is loaded from this file.

import { useEffect } from "react";
import { siteConfig } from "../../lib/site-config";

type PlausibleTags = { src?: string; domain?: string };
type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: PlausibleTags;
};

function loadScript(src: string, attrs: Record<string, string> = {}) {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  for (const [name, value] of Object.entries(attrs)) {
    script.setAttribute(name, value);
  }
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (typeof document === "undefined") return;

    const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags ?? {};

    // Google Analytics 4: gtag.js bootstrap, then its loader from the config's ga4 id.
    if (tags.ga4) {
      const w = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      loadScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    // Microsoft Clarity.
    if (tags.clarity) {
      const w = window as unknown as {
        clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
      };
      w.clarity =
        w.clarity ||
        function (...args: unknown[]) {
          (w.clarity!.q = w.clarity!.q || []).push(args);
        };
      loadScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    // Google Tag Manager.
    if (tags.gtm) {
      const w = window as unknown as { dataLayer?: Record<string, unknown>[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      loadScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    // Cloudflare Web Analytics.
    if (tags.cloudflare) {
      loadScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Plausible: the config carries both the script's src and the site domain.
    if (tags.plausible?.src && tags.plausible?.domain) {
      loadScript(tags.plausible.src, { "data-domain": tags.plausible.domain });
    }
  }, []);

  return null;
}
