import type { ComponentType } from "react";

import type { Route } from "../../lib/site-config";
import type { ChromeConfig } from "../../lib/chrome-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import AlternativesPage from "./AlternativesPage";
import ContactPage from "./ContactPage";
import CookiePolicyPage from "./CookiePolicyPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RefundPolicyPage from "./RefundPolicyPage";
import SynthidRemoverPage from "./SynthidRemoverPage";
import TermsPage from "./TermsPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.
//
// Route policy (2026-12-02 repair, maker decision ver_add2733e-dcf): the 11
// per-generator erase routes and the metadata routes render the site's real
// working tool on the page itself (VariantToolPage mounts the exact home
// WatermarkEraser / MetadataReport components) — a page whose copy promises
// in-browser cleaning never ships as a link to the home tool. The
// explainers (what-is-*, platform-label guides) stay article pages: they
// teach the task and hand the reader to the tool pages.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  // The chrome's own fields only (lib/chrome-config.ts): a page passes this
  // object to client components, so nothing beyond it may ship to the browser.
  config: ChromeConfig;
};

import GuidePage from "./GuidePage";
import { EraseVariantPage, MetadataToolPage } from "./VariantToolPage";

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/alternatives/": AlternativesPage,
  "/contact/": ContactPage,
  "/cookie-policy/": CookiePolicyPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/synthid-remover/": SynthidRemoverPage,
  "/terms/": TermsPage,

  // Per-generator erase variants — real erase-watermark tool on the page.
  "/adobe-firefly-watermark-remover/": EraseVariantPage,
  "/chatgpt-image-watermark-remover/": EraseVariantPage,
  "/copilot-watermark-remover/": EraseVariantPage,
  "/dall-e-watermark-remover/": EraseVariantPage,
  "/gemini-watermark-remover/": EraseVariantPage,
  "/gpt-image-watermark-remover/": EraseVariantPage,
  "/grok-watermark-remover/": EraseVariantPage,
  "/meta-ai-watermark-remover/": EraseVariantPage,
  "/midjourney-watermark-remover/": EraseVariantPage,
  "/nano-banana-watermark-remover/": EraseVariantPage,
  "/whisk-watermark-remover/": EraseVariantPage,

  // Metadata routes — real metadata-report tool on the page.
  "/ai-metadata-remover/": MetadataToolPage,
  "/c2pa-remover/": MetadataToolPage,
  "/content-credentials-remover/": MetadataToolPage,
  "/exif-remover/": MetadataToolPage,
  "/exif-viewer/": MetadataToolPage,
  "/remove-chatgpt-metadata/": MetadataToolPage,
  "/remove-location-from-photo/": MetadataToolPage,
  "/remove-metadata-from-photo/": MetadataToolPage,

  // Explainers and platform-label guides — article pages, no embedded tool.
  "/linkedin-content-credentials/": GuidePage,
  "/made-with-ai-label/": GuidePage,
  "/made-with-ai-tag-instagram/": GuidePage,
  "/pinterest-ai-modified/": GuidePage,
  "/what-is-c2pa/": GuidePage,
  "/what-is-exif-data/": GuidePage,
  "/what-is-synthid/": GuidePage,

  // How-to guides
  "/ai-watermark-removal/": GuidePage,
};
