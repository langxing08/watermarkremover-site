// The site's own event reporting (owner-accounts.md, Analytics):
// 1. every event is pushed onto window.__shipsiteEvents as { name, path, at };
// 2. events post to POST /api/_site/events as { name, path, props } —
//    navigator.sendBeacon when available, fetch with keepalive otherwise.
// The event mode is the site's default aggregate mode: no session id is kept
// and nothing is written to the browser on the page's behalf. A page_view is
// an entrance when its referrer is empty or another host; nothing is kept in
// the browser to tell. Task reasons are short site codes, never raw errors.
// External analytics ids come from lib/site-config.json "analyticsTags" (a
// provider → id map); when none are set, no tags are attached to events.
import siteConfig from "./site-config.json";

type Ev = { name: string; path: string; at: string; props?: Record<string, unknown> };

declare global {
  interface Window {
    __shipsiteEvents?: Ev[];
  }
}

function tagProps(): Record<string, unknown> | null {
  // analyticsTags is a provider → id map. A provider's id is usually a plain
  // string ("ga4": "G-…"); "plausible" carries { src, domain } (scripts/
  // csp-script-hosts.mjs reads the same src at build time), so normalize an
  // object entry to the site id it names before listing.
  const tags = (siteConfig as { analyticsTags?: Record<string, string | { src?: string; domain?: string }> }).analyticsTags ?? {};
  const ids = Object.values(tags)
    .map((tag) => (typeof tag === "string" ? tag : tag.domain || tag.src || ""))
    .filter(Boolean);
  return ids.length ? { tags: ids } : null;
}

function report(ev: Ev): void {
  if (typeof window === "undefined") return;
  (window.__shipsiteEvents ??= []).push({ name: ev.name, path: ev.path, at: ev.at });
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
