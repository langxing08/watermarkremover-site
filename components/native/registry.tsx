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

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

import GuidePage from "./GuidePage";

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/account/": AccountPage,
  "/alternatives/": AlternativesPage,
  "/checkout/": CheckoutPage,
  "/contact/": ContactPage,
  "/cookie-policy/": CookiePolicyPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/synthid-remover/": SynthidRemoverPage,
  "/terms/": TermsPage,

	"/adobe-firefly-watermark-remover/": GuidePage,
	"/ai-metadata-remover/": GuidePage,
	"/c2pa-remover/": GuidePage,
	"/chatgpt-image-watermark-remover/": GuidePage,
	"/copilot-watermark-remover/": GuidePage,
	"/dall-e-watermark-remover/": GuidePage,
	"/exif-remover/": GuidePage,
	"/exif-viewer/": GuidePage,
	"/gemini-watermark-remover/": GuidePage,
	"/gpt-image-watermark-remover/": GuidePage,
	"/grok-watermark-remover/": GuidePage,
	"/made-with-ai-label/": GuidePage,
	"/made-with-ai-tag-instagram/": GuidePage,
	"/meta-ai-watermark-remover/": GuidePage,
	"/midjourney-watermark-remover/": GuidePage,
	"/nano-banana-watermark-remover/": GuidePage,
	"/pinterest-ai-modified/": GuidePage,
	"/remove-chatgpt-metadata/": GuidePage,
	"/remove-location-from-photo/": GuidePage,
	"/remove-metadata-from-photo/": GuidePage,
	"/what-is-c2pa/": GuidePage,
	"/what-is-exif-data/": GuidePage,
	"/what-is-synthid/": GuidePage,
	"/whisk-watermark-remover/": GuidePage,
};

