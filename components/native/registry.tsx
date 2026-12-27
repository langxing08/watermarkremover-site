import type { ComponentType } from "react";

import type { Route } from "../../lib/site-config";
import type { ChromeConfig } from "../../lib/chrome-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import { EraseVariantPage } from "./VariantToolPage";
import { MetadataToolPage } from "./VariantToolPage";
import GuidePage from "./GuidePage";
import AlternativesPage from "./AlternativesPage";
import CheckoutPage from "./CheckoutPage";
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

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/adobe-firefly-watermark-remover/": EraseVariantPage,
  "/ai-metadata-remover/": MetadataToolPage,
  "/ai-watermark-removal/": GuidePage,
  "/alternatives/": AlternativesPage,
  "/c2pa-remover/": MetadataToolPage,
  "/chatgpt-image-watermark-remover/": EraseVariantPage,
  "/checkout/": CheckoutPage,
  "/contact/": ContactPage,
  "/content-credentials-remover/": MetadataToolPage,
  "/cookie-policy/": CookiePolicyPage,
  "/copilot-watermark-remover/": EraseVariantPage,
  "/dall-e-watermark-remover/": EraseVariantPage,
  "/exif-remover/": MetadataToolPage,
  "/exif-viewer/": MetadataToolPage,
  "/gemini-watermark-remover/": EraseVariantPage,
  "/gpt-image-watermark-remover/": EraseVariantPage,
  "/grok-watermark-remover/": EraseVariantPage,
  "/how-to-remove-watermark-from-photo/": GuidePage,
  "/linkedin-content-credentials/": GuidePage,
  "/made-with-ai-label/": GuidePage,
  "/made-with-ai-tag-instagram/": GuidePage,
  "/meta-ai-watermark-remover/": EraseVariantPage,
  "/midjourney-watermark-remover/": EraseVariantPage,
  "/nano-banana-watermark-remover/": EraseVariantPage,
  "/pinterest-ai-modified/": GuidePage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/remove-chatgpt-metadata/": MetadataToolPage,
  "/remove-location-from-photo/": MetadataToolPage,
  "/remove-metadata-from-photo/": MetadataToolPage,
  "/remove-moving-watermark-from-video/": GuidePage,
  "/remove-sora-veo-watermark/": GuidePage,
  "/remove-subtitles-from-video/": GuidePage,
  "/remove-watermark-bulk/": GuidePage,
  "/remove-watermark-for-etsy/": EraseVariantPage,
  "/remove-watermark-for-instagram/": EraseVariantPage,
  "/remove-watermark-for-shopify/": EraseVariantPage,
  "/remove-watermark-for-tiktok/": EraseVariantPage,
  "/remove-watermark-from-video/": GuidePage,
  "/remove-synthid-watermark/": SynthidRemoverPage,
  "/synthid-detection-checker/": GuidePage,
  "/synthid-remover/": SynthidRemoverPage,
  "/terms/": TermsPage,
  "/what-is-c2pa/": GuidePage,
  "/what-is-exif-data/": GuidePage,
  "/what-is-synthid/": GuidePage,
  "/whisk-watermark-remover/": EraseVariantPage,
};

