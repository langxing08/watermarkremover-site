"use client";

// The contact form. Posts to this site's own Worker (/api/_site/contact),
// which stores the message in D1; the status line says whether it was stored.
import { useState, type FormEvent } from "react";
import { uiStringsFor, fmt } from "../../lib/ui-strings";

export function ContactForm({ language }: { language?: string | null }) {
  const t = uiStringsFor(language ?? "en");
  const [status, setStatus] = useState("");
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setBad(false);
    setStatus(t.contactSending);
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
          path: window.location.pathname,
        }),
      });
      const payload = (await res.json().catch(() => null)) as { ok?: boolean; detail?: string } | null;
      if (res.ok && payload?.ok) {
        setStatus(t.contactSent);
        form.reset();
      } else {
        setBad(true);
        setStatus(fmt(t.contactFailed, payload?.detail ?? `HTTP ${res.status}`));
      }
    } catch {
      setBad(true);
      setStatus(fmt(t.contactFailed, "network error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form data-shipsite-contact className="contact-form" onSubmit={onSubmit}>
      <label>
        <span>{t.contactEmailLabel}</span>
        <input
          type="email"
          name="email"
          required
          autoComplete="email"
          placeholder={t.contactEmailPlaceholder}
        />
      </label>
      <label>
        <span>{t.contactMessageLabel}</span>
        <textarea name="message" required rows={6} placeholder={t.contactMessagePlaceholder} />
      </label>
      <div className="actions">
        <button type="submit" className="btn-primary" disabled={busy}>
          {busy ? t.contactSending : t.contactSend}
        </button>
      </div>
      <p data-shipsite-status role="status" aria-live="polite" className={bad ? "status bad" : "status"}>
        {status}
      </p>
      <p className="contact-note">{t.contactPrivacyNote}</p>
    </form>
  );
}
