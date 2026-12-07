// The config the shared chrome (components/site/SiteChrome.tsx) reads.
//
// A page holding a client component puts every prop it passes into the
// visitor's HTML (React serializes client props into the page's flight
// payload), so whatever the native pages hand to SiteHeader/SiteFooter ships
// to the browser. Passing the whole site config shipped every route tree, tool
// spec and runtime fact with it — and a capability id inside that payload made
// QA's real-use run resolve the metadata tool onto pages that only carry the
// chrome (2026-12-06). The chrome receives exactly its own fields; nothing
// else about the config leaves the server.

import type { SiteConfig } from "./site-config";

export type ChromeRoute = { path: string; navLabel?: string | null };

export type ChromeConfig = {
  brandName?: string | null;
  brandLogo?: string | null;
  language?: string | null;
  nav?: SiteConfig["nav"];
  navGroups?: SiteConfig["navGroups"];
  footerGroups?: SiteConfig["footerGroups"];
  footerNote?: string | null;
  /** ISO date (YYYY-MM-DD) the site's content was last revised; rendered by
   *  SiteFooter as the quiet "Updated <time>" freshness marker. */
  contentRevised?: string | null;
  contactEmail?: string | null;
  routes?: ChromeRoute[];
};

export function chromeConfig(config: SiteConfig): ChromeConfig {
  return {
    brandName: config.brandName,
    brandLogo: config.brandLogo,
    language: config.language,
    nav: config.nav,
    navGroups: config.navGroups,
    footerGroups: config.footerGroups,
    footerNote: config.footerNote,
    contentRevised: config.contentRevised,
    contactEmail: config.contactEmail,
    routes: (config.routes ?? []).map((route) => ({ path: route.path, navLabel: route.navLabel ?? null })),
  };
}
