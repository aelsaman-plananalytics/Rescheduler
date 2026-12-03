/**
 * How a date is written on screen.
 *
 * The backend speaks ISO (`2026-07-15`) everywhere and always will: it sorts
 * correctly as text, it is unambiguous, and every API payload and filter
 * input uses it. This module exists so that **display** can be UK order
 * (`15-07-2026`) without any of that changing.
 *
 * The distinction matters more than it looks. `07-08-2026` is the 7th of
 * August to a British planner and the 8th of July to an American one, and a
 * schedule is read by people who will not stop to check which convention the
 * tool chose. Picking one and applying it everywhere is the only way the
 * ambiguity goes away; applying it in some places and not others is worse
 * than not doing it at all, because then the reader cannot even learn the
 * rule.
 *
 * Nothing here parses or computes. Sorting still runs on the raw ISO values
 * (sortKeys.ts), filters still exchange ISO with `<input type="date">`, and
 * the Gantt geometry still works in real dates. This is the last step before
 * a string reaches a person.
 */

/** ISO `YYYY-MM-DD`, optionally with a time part this ignores. */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * `2026-07-15` -> `15-07-2026`.
 *
 * Anything that is not an ISO date comes back untouched rather than being
 * mangled or blanked. A value that reached here in an unexpected shape is
 * already a bug somewhere upstream, and showing it is how somebody notices;
 * silently printing an empty cell hides it.
 */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "";
  const match = ISO_DATE.exec(value);
  if (!match) return value;
  const [, year, month, day] = match;
  return `${day}-${month}-${year}`;
}

/** The same, for a range: `15-07-2026 - 30-09-2026`. Used where a start and
 * finish are shown together and an empty end should read as unknown rather
 * than as a missing separator. */
export function formatDateRange(
  start: string | null | undefined,
  finish: string | null | undefined,
): string {
  return `${formatDate(start) || "?"} - ${formatDate(finish) || "?"}`;
}
