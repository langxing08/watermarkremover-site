"use client";

// Reports one page_view per page load: the site is a static export, every
// navigation is a full page load and a plain <a> hop, so the effect firing on
// mount per load covers every route, direct opens included. The event goes to
// POST /api/_site/events through lib/analytics.ts (sendBeacon with keepalive
// fallback) and carries the entrance prop computed there.

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { trackPageView } from "../../lib/analytics";

export default function PageViewTracker() {
  const pathname = usePathname();
  useEffect(() => {
    trackPageView(pathname);
  }, [pathname]);
  return null;
}
