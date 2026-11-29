// Renders the inline markdown links the approved copy carries, [text](href),
// as anchors. Only the link's own text renders — the href never leaks into
// the page as plain text. Server-safe (no state, no client bundle).
import type { ReactNode } from "react";

const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;

export function Md({ text, className }: { text: string; className?: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const re = new RegExp(LINK_RE.source, "g");
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      out.push(<span key={`t${out.length}`}>{text.slice(last, m.index)}</span>);
    }
    const href = m[2];
    const external = /^https?:\/\//i.test(href);
    out.push(
      <a
        key={`a${out.length}`}
        href={href}
        {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
      >
        {m[1]}
      </a>
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push(<span key={`t${out.length}`}>{text.slice(last)}</span>);
  }
  return <p className={className}>{out}</p>;
}
