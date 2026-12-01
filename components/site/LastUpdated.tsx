// The page's last-updated marker. One shared component, so every page that
// commits to freshness renders the same shape — a quiet line whose date is a
// real <time dateTime> element — and no page invents its own wording or date
// source. Each page passes its own content record; the date comes from the
// page's content JSON ("updatedAt"), set when that page's copy last changed.
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function shownDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
}

export default function LastUpdated({ content }: { content?: unknown }) {
  const date = (content as { updatedAt?: unknown } | undefined)?.updatedAt;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return (
    <p className="last-updated">
      Last updated: <time dateTime={date}>{shownDate(date)}</time>
    </p>
  );
}
