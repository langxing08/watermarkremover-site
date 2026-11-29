// Account — one screen for a buyer: the plan panel (session, plan, remaining
// jobs, cancel link), then the approved copy around it. A free-tool visitor
// reads that no account is needed.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { AccountPanel } from "./AccountPanel";
import type { NativeRouteProps } from "./registry";

type Cta = { label: string; href: string; primary?: boolean };
type Sec = { id: string; title?: string; body?: string };

export default function AccountPage({ route, content, config }: NativeRouteProps) {
  const ctas = (content.ctas ?? []) as Cta[];
  const sections = (content.sections ?? []) as unknown as Sec[];
  const faq = content.faq ?? [];

  return (
    <>
      <SiteHeader config={config} route={route} />
      <main id="main">

        <article>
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
        </div>

        <section className="section">
          <AccountPanel language={config.language} />
        </section>

        {sections.map((sec) => (
          <section className="section" id={sec.id} key={sec.id}>
            <div className="read">
              <h2>{sec.title}</h2>
              {sec.body ? (
                <Md className="body-md" text={sec.body} />
              ) : null}
            </div>
          </section>
        ))}

        {faq.length ? (
          <section className="section">
            <div className="read">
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
        ) : null}

        </article>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
