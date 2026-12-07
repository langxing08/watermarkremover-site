"use client";

// Reports one page_view per page load: the site is a static export, every
// navigation is a full page load and a plain <a> hop, so the effect firing on
// mount per load covers every route, direct opens included. The event goes to
// POST /api/_site/events through lib/analytics.ts (sendBeacon with keepalive
// fallback) and carries the entrance prop computed there.

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { configureAnalyticsTags, trackPageView, type TagValue } from "../../lib/analytics";

export default function PageViewTracker({ analyticsTags }: { analyticsTags?: Record<string, TagValue> }) {
  const pathname = usePathname();
  useEffect(() => {
    // The tag ids arrive as a prop from the root layout (server-read
    // lib/site-config.json "analyticsTags") and are configured before the
    // first report, so every event on the page carries them.
    configureAnalyticsTags(analyticsTags);
    trackPageView(pathname);
  }, [pathname, analyticsTags]);
  return null;
}
