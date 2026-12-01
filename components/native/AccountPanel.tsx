"use client";

// The account screen. The site launches free-first: the free tool needs no
// account, there is no session to read, and sign-in and plan management
// switch on when the owner connects them — so this panel shows the
// signed-out explainer only. The session and plan sections (and the
// /api/auth and /api/pay routes they read) come back with sign-in; nothing
// here links into those routes while they are not served.
import { uiStringsFor } from "../../lib/ui-strings";

export function AccountPanel({ language }: { language?: string | null }) {
  const t = uiStringsFor(language ?? "en");

  return (
    <div className="account-panel">
      <h2>{t.accountPanelTitle}</h2>
      <h3>{t.accountSignedOutTitle}</h3>
      <p className="account-out-note">{t.accountSignedOutNote}</p>
    </div>
  );
}
