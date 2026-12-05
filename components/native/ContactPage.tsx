// Contact — the way in: the message form sits where the eye lands, right
// under the page head, and the approved sections around it explain what to
// write and what the site cannot help with.
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { Md } from "./md";
import { ContactForm } from "./ContactForm";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";
import LastUpdated from "../site/LastUpdated";

type Cta = { label: string; href: string; primary?: boolean };
type Sec = { id: string; title?: string; body?: string; items?: { title: string; body?: string }[] };

export default function ContactPage({ route, content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language ?? "en");
  const ctas = (content.ctas ?? []) as Cta[];
  const sections = (content.sections ?? []) as unknown as Sec[];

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

        <section className="section" id="write">
          <div className="contact-card">
            <h2>{t.contactFormTitle}</h2>
            <ContactForm language={config.language} />
          </div>
        </section>

        {sections.map((sec) => {
          if (sec.id === "what-to-write-about") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <h2>{sec.title}</h2>
                {sec.body ? (
                  <Md className="section-body" text={sec.body} />
                ) : null}
                <div className="dtable-wrap">
                  <table className="dtable contact-topics">
                    <tbody>
                      {(sec.items ?? []).map((p) => (
                        <tr key={p.title}>
                          <th scope="row">{p.title}</th>
                          <td>{p.body ? <Md text={p.body ?? ""} /> : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          }
          if (sec.id === "what-we-cannot-help-with") {
            return (
              <section className="section" id={sec.id} key={sec.id}>
                <div className="read">
                  <h2>{sec.title}</h2>
                  {sec.body ? (
                    <Md className="body-md" text={sec.body} />
                  ) : null}
                </div>
              </section>
            );
          }
          return null;
        })}

        <section className="section contact-next" id="next">
          <div className="contact-next-card">
            <h2>{t.contactNextTitle}</h2>
            <p>{t.contactNextBody}</p>
            <a className="btn-primary" href="/">{t.contactNextCta}</a>
          </div>
        </section>

        </article>
        <LastUpdated content={content} />
      </main>
      <SiteFooter config={config} />
    </>
  );
}
