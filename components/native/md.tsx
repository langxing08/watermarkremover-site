// Inline renderer for the approved copy. Server-safe (no state, no client
// bundle).
import type { ReactNode } from "react";

const COPY_RE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;

// The one copy renderer the pages share: turns each [label](href) into an
// <a> and **bold** into <strong>. Only the link's own text renders — the
// href never leaks into the page as plain text.
export function renderCopy(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  const re = new RegExp(COPY_RE.source, "g");
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      out.push(<span key={`t${out.length}`}>{text.slice(last, m.index)}</span>);
    }
    if (m[2] !== undefined) {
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
    } else {
      out.push(<strong key={`b${out.length}`}>{m[3]}</strong>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    out.push(<span key={`t${out.length}`}>{text.slice(last)}</span>);
  }
  return out;
}

export function Md({ text, className }: { text: string; className?: string }) {
  return <p className={className}>{renderCopy(text)}</p>;
}
