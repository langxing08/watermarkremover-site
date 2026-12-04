"use client";

// The site's shared chrome: header (brand, grouped nav, pricing action, phone
// menu) and footer (groups from config + the owner's fineprint). Words the
// chrome itself writes come from lib/ui-strings.ts; every label that names a
// page comes from config (lib/site-config.json) as props — this component
// never imports site-config itself.

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { uiStringsFor } from "../../lib/ui-strings";

export type ChromeLink = { label: string; href: string };
export type ChromeRoute = { path: string; navLabel?: string | null };

export type ChromeConfig = {
  brandName?: string | null;
  brandLogo?: string | null;
  language?: string | null;
  nav?: ChromeLink[] | null;
  navGroups?: { label: string; items: ChromeLink[] }[] | null;
  footerGroups?: { title: string; links: ChromeLink[] }[] | null;
  footerNote?: string | null;
  contactEmail?: string | null;
  routes?: ChromeRoute[] | null;
};

// The brand mark: a photo frame crossed by one amber mask stroke — the only
// recurring glyph on the site.
export function MaskGlyph({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect x="10" y="10" width="44" height="44" rx="10" fill="none" stroke="#f1f3f6" strokeWidth="5" />
      <path d="M21 43 L43 21" fill="none" stroke="#f0b429" strokeWidth="9" strokeLinecap="round" />
    </svg>
  );
}

// aria-current compares with the trailing slash normalized away, so it holds
// whether the router reports "/pricing" or "/pricing/".
function currentProps(href: string, route: string | null | undefined) {
  const norm = (p: string) => (p !== "/" && !p.endsWith("/") ? `${p}/` : p);
  return route && norm(href) === norm(route) ? ({ "aria-current": "page" } as const) : {};
}

export function SiteHeader({
  config,
  currentPath,
  route: routeProp,
}: {
  config: ChromeConfig;
  // Optional override for a page that renders the header for a path the
  // router does not report (frozen pages, native tool homes).
  currentPath?: string;
  // Legacy per-page hint. aria-current comes from usePathname, so pages pass
  // nothing; this is only a fallback for when no pathname exists.
  route?: string | { path: string };
}) {
  const pathname = usePathname();
  const passed = typeof routeProp === "string" ? routeProp : routeProp?.path;
  const route = currentPath ?? pathname ?? passed ?? "/";
  const t = uiStringsFor(config.language ?? "en");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // The last nav item is the header's primary action (Pricing); the rest are
  // grouped links beside the brand, then the nav groups, then the contact
  // page so it is reachable from the header as the comp drew it.
  const nav = config.nav ?? [];
  const cta = nav.length > 1 ? nav[nav.length - 1] : undefined;
  const links = [
    ...nav.slice(0, nav.length > 1 ? nav.length - 1 : nav.length),
    ...(config.navGroups ?? []).flatMap((group) => group.items),
  ];
  const contact = (config.routes ?? []).find((candidate) => candidate.path === "/contact/");
  if (contact?.navLabel && !links.some((link) => link.href === "/contact/")) {
    links.push({ label: contact.navLabel, href: contact.path });
  }

  return (
    <header className="site-header">
      <a className="skip-link" href="#main">{t.skipToContent}</a>
      <a className="brand" href="/" {...currentProps("/", route)}>
        {config.brandLogo ? (
          <img src={config.brandLogo} alt="" width={26} height={26} />
        ) : (
          <MaskGlyph />
        )}
        <span>{config.brandName ?? "WatermarkRemover"}</span>
      </a>
      <nav className="site-nav" aria-label="Primary">
        {links.map((link) => (
          <a key={link.href} href={link.href} {...currentProps(link.href, route)}>
            {link.label}
          </a>
        ))}
      </nav>
      {cta ? (
        <a className="btn-primary header-cta" href={cta.href} {...currentProps(cta.href, route)}>
          {cta.label}
        </a>
      ) : null}
      {/* Native <details> drawer: the Menu toggle works before hydration
          (static export), so a first-paint click still opens the menu. */}
      <details
        className="mobile-wrap"
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary className="menu-btn" aria-expanded={open} aria-controls="mobile-menu">
          <span className="menu-label-closed">{t.menuOpen}</span>
          <span className="menu-label-open">{t.menuClose}</span>
        </summary>
        <nav id="mobile-menu" className="mobile-panel mobile-nav" aria-label="Mobile">
          {[...links, ...(cta ? [cta] : [])].map((link) => (
            <a
              key={link.href}
              href={link.href}
              onClick={() => setOpen(false)}
              {...currentProps(link.href, route)}
            >
              {link.label}
            </a>
          ))}
        </nav>
      </details>
    </header>
  );
}

export function SiteFooter({ config }: { config: ChromeConfig }) {
  return (
    <footer className="site-footer">
      {(config.footerGroups ?? []).map((group) => (
        <nav key={group.title} aria-label={group.title}>
          <h3>{group.title}</h3>
          <ul>
            {group.links.map((link) => (
              <li key={link.href}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
          </ul>
        </nav>
      ))}
      {config.contactEmail ? (
        <p className="fineprint">
          <a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>
        </p>
      ) : null}
      <p className="fineprint">{config.footerNote}</p>
      <p className="fineprint made-with">
        Made with{" "}
        <a href="https://shipsite.ai">ShipSite.ai</a>
      </p>
    </footer>
  );
}
