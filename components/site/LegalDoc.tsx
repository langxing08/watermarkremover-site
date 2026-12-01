// Shared legal document layout for the four policy pages (privacy, terms,
// refund policy, cookie policy). A quiet reading document in the site's
// darkroom system: page head, prose sections in one reading column, lists
// where the copy carries them, FAQ when the page has one.
import { Md } from "../native/md";
import LastUpdated from "./LastUpdated";

type DocSection = { id: string; title: string; body?: string; items?: unknown[] };
type DocFaq = { question: string; answer: string };

function itemText(item: unknown): string {
  if (typeof item === "string") return item;
  const it = item as { title?: string; body?: string; text?: string };
  return it.body ?? it.text ?? it.title ?? "";
}

export default function LegalDoc({
  content,
}: {
  content: { h1: string; heroText?: string; sections?: DocSection[]; faq?: DocFaq[] };
}) {
  return (
    <article className="doc">
      <header className="pagehead">
        <div className="read">
          <h1>{content.h1}</h1>
          {content.heroText ? <p className="article-lede">{content.heroText}</p> : null}
        </div>
      </header>
      <div className="doc-body">
        {(content.sections ?? []).map((s) => (
          <section key={s.id} id={s.id} className="doc-section">
            <h2>{s.title}</h2>
            {s.body ? (
              <div className="body-md">
                <Md text={s.body} />
              </div>
            ) : null}
            {s.items?.length ? (
              <ul className="doc-list">
                {s.items.map((it, i) => (
                  <li key={i}>{itemText(it)}</li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}
        {content.faq?.length ? (
          <section className="doc-section">
            <h2>Frequently asked</h2>
            <div className="faq-list">
              {content.faq.map((q, i) => (
                <details key={i} className="faq-item">
                  <summary>{q.question}</summary>
                  <div className="body-md">
                    <Md text={q.answer} />
                  </div>
                </details>
              ))}
            </div>
          </section>
        ) : null}
        <LastUpdated content={content} />
      </div>
    </article>
  );
}
