// Alternatives — the page for a visitor picking a tool. The approved copy's
// sections render in order: the short answer, the five-tool comparison table
// (each competitor's pricing page linked as its source), who each tool suits,
// and the questions before choosing.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { FACT_LINE } from "./fact-line";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

type Cta = { label: string; href: string; primary?: boolean };
type Sec = {
  id: string;
  title?: string;
  body?: string;
  items?: { title: string; body?: string }[];
  table?: {
    caption?: string;
    columns?: string[];
    rows?: { cells: string[]; recordKey?: string; sourceUrl?: string }[];
    lastCheckedAt?: string;
  };
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export default function AlternativesPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language ?? "en");
  const ctas = (content.ctas ?? []) as Cta[];
  const sections = (content.sections ?? []) as unknown as Sec[];
  const faq = content.faq ?? [];

  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main">
        <div className="pagehead">
          <h1>{content.h1}</h1>
          <Md className="article-lede" text={content.heroText ?? ""} />
          {ctas.length ? (
            <div className="cta-row">
              {ctas.map((c) => (
                <a key={c.label} className={c.primary ? "btn-primary" : "btn-outline"} href={c.href}>
                  {c.label}
                </a>
              ))}
            </div>
          ) : null}
          <Md className="body-md fact-note" text={FACT_LINE} />
        </div>

        {sections.map((sec) => {
          if (sec.id === "answer") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <div className="answer-grid">
                  <div className="read">
                    <h2>{sec.title}</h2>
                    {sec.body ? (
                      <Md className="body-md" text={sec.body} />
                    ) : null}
                  </div>
                  <aside className="answer-aside" aria-label="Key facts at a glance">
                    <h3>At a glance</h3>
                    <ul>
                      <li>Same core job everywhere: erase a visible mark, rebuild the pixels underneath.</li>
                      <li>The honest differences: free limits, price per job, where your file goes.</li>
                      <li>Free use here stays on your device; only a paid cloud refine sends a file to a server.</li>
                    </ul>
                  </aside>
                </div>
              </section>
            );
          }
          if (sec.id === "table") {
            const tbl = sec.table;
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? (
                  <Md className="section-body" text={sec.body} />
                ) : null}
                {tbl ? (
                  <div className="dtable-wrap">
                    <table className="dtable">
                      {tbl.caption ? <caption>{tbl.caption}</caption> : null}
                      <thead>
                        <tr>
                          {(tbl.columns ?? []).map((c) => (
                            <th key={c} scope="col">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {(tbl.rows ?? []).map((row, i) => {
                          const url = row.sourceUrl ?? "";
                          const linkable = !!url && !url.includes("site.example");
                          return (
                            <tr key={row.recordKey ?? i}>
                              {row.cells.map((cell, j) => {
                                if (j === 4) {
                                  return (
                                    <td key={j}>
                                      {linkable ? (
                                        <a href={url} target="_blank" rel="noreferrer noopener">
                                          {hostOf(url)}
                                        </a>
                                      ) : (
                                        cell
                                      )}
                                    </td>
                                  );
                                }
                                return <td key={j}>{cell}</td>;
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </section>
            );
          }
          if (sec.id === "profiles") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <div className="read">
                  <h2>{sec.title}</h2>
                  {sec.body ? (
                    <Md className="section-body" text={sec.body} />
                  ) : null}
                  <div className="profiles">
                    {(sec.items ?? []).map((p) => (
                      <article className="profile" key={p.title}>
                        <h3>{p.title}</h3>
                        <Md text={p.body ?? ""} />
                      </article>
                    ))}
                  </div>
                </div>
              </section>
            );
          }
          if (sec.id === "faq") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <div className="read">
                  <h2>{sec.title}</h2>
                  {sec.body ? (
                    <Md className="section-body" text={sec.body} />
                  ) : null}
                  <div className="faq-list">
                    {faq.map((q) => (
                      <details key={q.question}>
                        <summary>{q.question}</summary>
                        <Md className="body-md" text={q.answer} />
                      </details>
                    ))}
                  </div>
                </div>
              </section>
            );
          }
          return null;
        })}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
