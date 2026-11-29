import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import AccountPage from "./AccountPage";
import AlternativesPage from "./AlternativesPage";
import CheckoutPage from "./CheckoutPage";
import ContactPage from "./ContactPage";
import CookiePolicyPage from "./CookiePolicyPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RefundPolicyPage from "./RefundPolicyPage";
import SynthidRemoverPage from "./SynthidRemoverPage";
import TermsPage from "./TermsPage";
import KeywordPage from "./KeywordPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.
// The owner's long-tail keyword pages (chat items B1-B8) share the
// KeywordPage shell; each page's content JSON drives it.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/account/": AccountPage,
  "/adobe-firefly-watermark-remover/": KeywordPage,
  "/ai-metadata-remover/": KeywordPage,
  "/alternatives/": AlternativesPage,
  "/c2pa-remover/": KeywordPage,
  "/chatgpt-image-watermark-remover/": KeywordPage,
  "/contact/": ContactPage,
  "/checkout/": CheckoutPage,
  "/copilot-watermark-remover/": KeywordPage,
  "/cookie-policy/": CookiePolicyPage,
  "/dall-e-watermark-remover/": KeywordPage,
  "/exif-remover/": KeywordPage,
  "/exif-viewer/": KeywordPage,
  "/gemini-watermark-remover/": KeywordPage,
  "/gpt-image-watermark-remover/": KeywordPage,
  "/grok-watermark-remover/": KeywordPage,
  "/made-with-ai-tag-instagram/": KeywordPage,
  "/meta-ai-watermark-remover/": KeywordPage,
  "/midjourney-watermark-remover/": KeywordPage,
  "/nano-banana-watermark-remover/": KeywordPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/pinterest-ai-modified/": KeywordPage,
  "/refund-policy/": RefundPolicyPage,
  "/remove-chatgpt-metadata/": KeywordPage,
  "/remove-location-from-photo/": KeywordPage,
  "/remove-made-with-ai-label/": KeywordPage,
  "/remove-metadata-from-photo/": KeywordPage,
  "/synthid-remover/": SynthidRemoverPage,
  "/terms/": TermsPage,
  "/whisk-watermark-remover/": KeywordPage,
  "/what-is-c2pa/": KeywordPage,
  "/what-is-exif-data/": KeywordPage,
  "/what-is-synthid/": KeywordPage,
};
