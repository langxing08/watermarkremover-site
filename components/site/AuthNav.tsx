"use client";

// The header's account control. The static page renders the signed-out state
// (so the visible Sign in control with data-shipsite-google-login is in the
// HTML); after mount it checks the session and swaps to the account link.
import { useEffect, useState } from "react";
import { uiStringsFor } from "../../lib/ui-strings";

export function AuthNav({ language }: { language?: string | null }) {
  const t = uiStringsFor(language ?? "en");
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me", { headers: { accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { signed_in?: boolean } | null) => {
        if (alive && d && d.signed_in) setSignedIn(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  if (signedIn) {
    return (
      <a className="auth-nav" href="/account/">
        {t.yourAccount}
      </a>
    );
  }
  return (
    <a
      className="auth-nav"
      data-shipsite-google-login
      href="/api/auth/google/start?return_to=%2Faccount%2F"
    >
      {t.signIn}
    </a>
  );
}
