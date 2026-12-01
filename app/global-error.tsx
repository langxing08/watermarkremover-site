"use client";

// The app's global error screen. It replaces Next's built-in one, whose
// fallback "Back" button navigates with window.history.back() — a navigation
// whose target the page does not control. This site's rule (owner principle
// P28) is that every navigation goes to a literal, same-site path, and the
// built-in screen was the last non-literal navigation left in the served
// bundle (QA flagged it as a possible open redirect on the tool pages).
// Both actions here are literal: "Try again" re-runs the failed render in
// place, and the link home is a plain anchor to "/".
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          background: "#14161a",
          color: "#f1f3f6",
          fontFamily: "'Instrument Sans','Segoe UI',system-ui,sans-serif",
          minHeight: "100vh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
        }}
      >
        <main
          style={{
            maxWidth: "560px",
            width: "100%",
            background: "#1e222a",
            borderRadius: "14px",
            padding: "32px",
            boxSizing: "border-box",
          }}
        >
          <h1 style={{ fontSize: "24px", lineHeight: 1.3, margin: "0 0 12px" }}>Something went wrong</h1>
          <p style={{ color: "#9aa6b2", lineHeight: 1.5, margin: "0 0 24px" }}>
            The page hit an error in your browser and could not finish rendering. Nothing you had open was sent anywhere.
          </p>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <button
              onClick={reset}
              style={{
                background: "#f0b429",
                color: "#14161a",
                border: "none",
                borderRadius: "10px",
                padding: "12px 20px",
                fontSize: "16px",
                fontWeight: 700,
                minHeight: "44px",
                cursor: "pointer",
              }}
            >
              Try again
            </button>
            <a
              href="/"
              style={{
                background: "transparent",
                color: "#f0b429",
                border: "1px solid #f0b429",
                borderRadius: "10px",
                padding: "12px 20px",
                fontSize: "16px",
                fontWeight: 700,
                minHeight: "44px",
                display: "inline-flex",
                alignItems: "center",
                textDecoration: "none",
              }}
            >
              Go to the watermark remover
            </a>
          </div>
          {error?.digest ? (
            <p style={{ color: "#9aa6b2", fontSize: "13px", marginTop: "24px", marginBottom: 0 }}>
              Error reference: {error.digest}
            </p>
          ) : null}
        </main>
      </body>
    </html>
  );
}
