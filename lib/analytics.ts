// The site's own event reporting (owner-accounts.md, Analytics):
// 1. every event is pushed onto window.__shipsiteEvents as { name, path, at };
// 2. events post to POST /api/_site/events as { name, path, props } —
//    navigator.sendBeacon when available, fetch with keepalive otherwise.
// The event mode is the site's default aggregate mode: no session id is kept
// and nothing is written to the browser on the page's behalf. A page_view is
// an entrance when its referrer is empty or another host; nothing is kept in
// the browser to tell. Task reasons are short site codes, never raw errors.
// External analytics ids come from lib/site-config.json "analyticsTags" (a
// provider → id map), passed in once from the root layout (app/layout.tsx)
// through configureAnalyticsTags: the layout reads the map on the server and
// hands the small id set down, so this module — imported by client components
// — never bundles the site config itself. When none are set, no tags are
// attached to events.

type Ev = { name: string; path: string; at: string; props?: Record<string, unknown> };

declare global {
  interface Window {
    __shipsiteEvents?: Ev[];
    // Microsoft Clarity's project id sets window.clarity when its script loads
    // (production only); the optional call chain is a no-op before that.
    clarity?: ((action: "event" | "set", ...rest: unknown[]) => void) & { q?: unknown[] };
  }
}

// analyticsTags values are provider ids as strings, except the plan's Plausible
// key, which carries { src, domain } (owner-accounts.md, Analytics). Flatten to
// the domain string so an object value never reaches event props as an object
// (Bing Analytics "Tags: [object Object]", 2026-12-04).
export type TagValue = string | { src?: string; domain?: string };

let analyticsTags: Record<string, TagValue> | null = null;

export function configureAnalyticsTags(tags?: Record<string, TagValue>): void {
  analyticsTags = tags ?? null;
}

function tagProps(): Record<string, unknown> | null {
  const ids = Object.values(analyticsTags ?? {})
    .map((value) => (typeof value === "string" ? value : (value?.domain ?? "")))
    .filter(Boolean);
  return ids.length ? { tags: ids } : null;
}

function report(ev: Ev): void {
  if (typeof window === "undefined") return;
  (window.__shipsiteEvents ??= []).push({ name: ev.name, path: ev.path, at: ev.at });
  // Microsoft Clarity (owner-accounts.md, Events): tag every recorded event so
  // the owner's Studio can open the recordings of one funnel step. A no-op
  // wherever the Clarity script is not loaded (a preview, or the tag unset).
  window.clarity?.("event", ev.name);
  window.clarity?.("set", "funnel_step", ev.name);
  const body = JSON.stringify({ name: ev.name, path: ev.path, props: ev.props });
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/_site/events", new Blob([body], { type: "application/json" }));
      return;
    }
  } catch {
    // fall through to fetch
  }
  void fetch("/api/_site/events", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {});
}

export function trackPageView(path: string): void {
  if (typeof window === "undefined") return;
  let otherHost = true;
  const ref = document.referrer;
  try {
    otherHost = ref ? new URL(ref).host !== window.location.host : true;
  } catch {
    otherHost = true;
  }
  const props: Record<string, unknown> = { entrance: otherHost };
  const tags = tagProps();
  report({ name: "page_view", path, at: new Date().toISOString(), props: tags ? { ...props, ...tags } : props });
}

// The paywall card was seen (conversion funnel, step 1 "measure the truth"):
// one paywall_shown per surface per page view, reported through the same
// pipeline as page_view (window.__shipsiteEvents + POST /api/_site/events,
// which stores it in the shared shipsite_events table). The site is a static
// export — every navigation is a full page load — so this module-level record
// lives exactly one page view; it keeps a re-render, a hydration replay or a
// sheet folding back to its inline card from repeating the event. The surface
// names where the card stood (the Paywall.tsx moment: "result", "wait",
// "limit", …); the page's own path rides along as the event's path, so the
// homepage step reads under path "/".
const paywallShownSurfaces = new Set<string>();

export function trackPaywallShown(surface: string, props?: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  const key = surface.trim().toLowerCase().slice(0, 40);
  if (!key || paywallShownSurfaces.has(key)) return;
  paywallShownSurfaces.add(key);
  const base: Record<string, unknown> = { ...props, surface: key };
  const tags = tagProps();
  report({
    name: "paywall_shown",
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

// purchase_click (conversion funnel, the "click buy" step): one event per
// moment/offer entry per page view, fired in the buy button's click handler
// (Get Pro / Get Studio — a paywall card's data-shipsite-cta or the pricing
// page's checkout CTA) before the browser starts navigating to checkout, so
// the funnel step pairs with the paywall_shown of the same moment. Reported
// through the same pipeline as page_view (window.__shipsiteEvents + POST
// /api/_site/events, which stores it in the shared shipsite_events table).
// The site is a static export — every navigation is a full page load — so
// this module-level record lives exactly one page view; it keeps a double
// click, a slow beacon or a re-render from repeating the event. moment names
// where the trip started ("pricing", or the Paywall.tsx moment: "result",
// "wait", "limit", …) and offer the pricing contract's offer id.
const purchaseClickKeys = new Set<string>();

export function trackPurchaseClick(props: { moment: string; offer: string }): void {
  if (typeof window === "undefined") return;
  const moment = props.moment.trim().toLowerCase().slice(0, 40);
  const offer = props.offer.trim().slice(0, 40);
  const key = `${moment}|${offer}`;
  if (!moment || !offer || purchaseClickKeys.has(key)) return;
  purchaseClickKeys.add(key);
  const base: Record<string, unknown> = { moment, offer };
  const tags = tagProps();
  report({
    name: "purchase_click",
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

// checkout_open (conversion funnel, the "open the payment page" step): one
// event per moment/offer entry per page view, fired when the checkout page
// itself mounts (components/native/CheckoutPage.tsx) — every entry into
// checkout records it, however the visitor arrived. The two unhappy entries
// each add one more event carrying a short reason code: reason
// "open_failed" when the checkout could not be opened, "login_required"
// when it asked for a sign-in first (CheckoutPage reads the markers off its
// own URL; a raw error never rides along). Same pipeline and per-page-view
// dedupe as the other funnel steps; the reason joins the dedupe key, so the
// reasoned event and the plain one can both fire on one entry.
const checkoutOpenKeys = new Set<string>();

export function trackCheckoutOpen(props: { moment: string; offer: string; reason?: string }): void {
  if (typeof window === "undefined") return;
  const moment = props.moment.trim().toLowerCase().slice(0, 40);
  const offer = props.offer.trim().slice(0, 40);
  const reason = props.reason?.trim().toLowerCase().slice(0, 40) ?? "";
  const key = `${moment}|${offer}|${reason}`;
  if (!moment || !offer || checkoutOpenKeys.has(key)) return;
  checkoutOpenKeys.add(key);
  const base: Record<string, unknown> = { moment, offer };
  if (reason) base.reason = reason;
  const tags = tagProps();
  report({
    name: "checkout_open",
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

export function trackTask(
  task: string,
  step: "start" | "complete" | "export",
  props?: Record<string, unknown>,
): void {
  const base: Record<string, unknown> = { task, ...props };
  const tags = tagProps();
  report({
    name: `task_${step}`,
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

export function trackTaskError(task: string, reason: string): void {
  const base: Record<string, unknown> = { task, reason };
  const tags = tagProps();
  report({
    name: "task_error",
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

// Tool run outcome (2026-12-11 change: every run ends with a result): one
// "tool_result" or "tool_failure" event per finished tool run, so the funnel
// pairs them with the tool's start event and reads a result rate plus the
// cause of every run that came back empty. Both events always carry the
// retry flag and is_auto_retry; a failure always names its reason/reasonKey
// (short catalogue codes, never raw errors), a result carries them only
// when the delivered copy came through a fallback (the engine pass failed
// and the on-device repair finished the job).
export function trackToolOutcome(
  task: string,
  outcome: "result" | "failure",
  props: { reason?: string; reasonKey?: string; retry?: boolean; is_auto_retry?: boolean } = {},
): void {
  const base: Record<string, unknown> = {
    task,
    retry: props.retry === true,
    is_auto_retry: props.is_auto_retry === true,
  };
  if (props.reason) base.reason = props.reason;
  if (props.reasonKey) base.reasonKey = props.reasonKey;
  const tags = tagProps();
  report({
    name: `tool_${outcome}`,
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

// tool_job (owner-accounts.md, Analytics): once per job of the tool, reported
// at the visitor's first action after the result or the failure. The tool
// stores the finished job with reportToolJob, then names the first action with
// reportToolJobNext; pagehide without an action reports next: "leave" through
// sendBeacon.
export type ToolJobNext = "play" | "download" | "adjust" | "retry" | "another" | "leave";

let pendingToolJob: { props: Record<string, unknown>; reported: boolean } | null = null;

function sendToolJob(next: ToolJobNext): void {
  if (!pendingToolJob) return;
  const base: Record<string, unknown> = { next, ...pendingToolJob.props };
  const tags = tagProps();
  report({
    name: "tool_job",
    path: typeof location !== "undefined" ? location.pathname : "/",
    at: new Date().toISOString(),
    props: tags ? { ...base, ...tags } : base,
  });
}

export function reportToolJob(props: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  pendingToolJob = { props, reported: false };
}

export function reportToolJobNext(next: ToolJobNext): void {
  if (typeof window === "undefined" || !pendingToolJob || pendingToolJob.reported) return;
  pendingToolJob.reported = true;
  sendToolJob(next);
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    if (pendingToolJob && !pendingToolJob.reported) {
      pendingToolJob.reported = true;
      sendToolJob("leave");
    }
  });
}
