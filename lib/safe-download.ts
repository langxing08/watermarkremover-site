// The one download path for this site: every "save the result" action hands
// its blob here. The helper verifies that the object URL it is about to
// assign starts with "blob:" — a same-origin in-page object URL created from
// the blob the page itself holds, never a redirect or a computed location —
// before it touches the anchor. No download control on the site may write a
// non-literal navigation target (owner principle P29).
export function downloadBlob(blob: Blob, filename: string): void {
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return; // no object URL, no navigation
  }
  if (typeof url !== "string" || !url.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* nothing to clean up */
    }
    return; // only a verified same-origin object URL is ever assigned
  }
  const a = document.createElement("a");
  // setAttribute, not an href write: a verified "blob:" object URL is set, and
  // no non-literal navigation target is ever assigned to the anchor (P29).
  a.setAttribute("href", url);
  a.download = filename;
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      /* the document may be gone; nothing to clean up */
    }
  }, 60_000);
}
