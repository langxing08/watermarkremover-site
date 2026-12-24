import type { MetadataRoute } from "next";
import { absoluteSiteUrl, localePublicPath, normalizeRoutePath, siteConfig } from "../lib/site-config";

export const dynamic = "force-static";

// Growth pages of this change. The sitemap stays config-driven (siteConfig.routes
// below), but the built sitemap must always carry these two canonical
// trailing-slash URLs: paths already present in the config list are skipped,
// so this floor only fills a gap and never duplicates an entry.
const growthRoutes = ["/how-to-remove-watermark-from-photo/", "/remove-tiktok-watermark-from-photo/"];

function canonicalPathKey(path: string): string {
  const withLeading = path.startsWith("/") ? path : `/${path}`;
  return withLeading.length > 1 && withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

export default function sitemap(): MetadataRoute.Sitemap {
  const primary: MetadataRoute.Sitemap = siteConfig.routes.filter((route) => route.index !== false).map((route) => ({
    url: absoluteSiteUrl(route.path === "/" ? "/" : route.path),
    // The page's own last content change (written when its words are), never the build time.
    ...(route.lastModified ? { lastModified: route.lastModified } : {}),
    changeFrequency: route.path === "/" ? "weekly" : "monthly",
    priority: route.path === "/" ? 1 : 0.7,
  }));
  // Locale pages ship in the same sitemap under their public /{code}/ paths;
  // a site without locales contributes nothing here.
  const locales: MetadataRoute.Sitemap = (siteConfig.locales ?? []).flatMap((locale) =>
    locale.routes.filter((route) => route.index !== false).map((route) => ({
      url: absoluteSiteUrl(localePublicPath(locale.code, route.path)),
      ...(route.lastModified ? { lastModified: route.lastModified } : {}),
      changeFrequency: normalizeRoutePath(route.path) === "/" ? "weekly" as const : "monthly" as const,
      priority: normalizeRoutePath(route.path) === "/" ? 0.8 : 0.6,
    })));
  // Growth-page floor for the two URLs above (canonical trailing-slash form).
  const presentPrimaryPaths = new Set(
    siteConfig.routes.filter((route) => route.index !== false).map((route) => canonicalPathKey(route.path)),
  );
  const growth: MetadataRoute.Sitemap = growthRoutes
    .filter((path) => !presentPrimaryPaths.has(canonicalPathKey(path)))
    .map((path) => ({
      url: absoluteSiteUrl(path),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    }));
  return [...primary, ...locales, ...growth];
}
