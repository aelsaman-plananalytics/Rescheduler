/**
 * Maps ISO dates onto pixel x-coordinates over a fixed domain, for drawing
 * Gantt bars. Pure rendering utility - no knowledge of WBS, Activity Codes,
 * grouping, or bars themselves; callers pass in whatever dates they want the
 * domain computed from.
 */

export interface DateDomain {
  minMs: number;
  maxMs: number;
}

/**
 * A schedule date as a moment on one clock.
 *
 * P6's dates carry no time zone - "2027-06-01T08:00:00" is eight o'clock on
 * the programme's own wall clock - and a bare date like "2027-06-01" is a
 * day. JavaScript reads the first as local time and the second as UTC, so in
 * British Summer Time every bar sat an hour away from the ruler drawn under
 * it. Reading both as UTC keeps them on the same clock in every season and
 * every time zone; nothing here is about real-world instants.
 */
export function instantMs(iso: string): number {
  const zoned = /[zZ]$|[+-]\d\d:?\d\d$/.test(iso);
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso);
  return new Date(zoned || dateOnly ? iso : `${iso}Z`).getTime();
}

export function computeDateDomain(dates: Array<string | null | undefined>): DateDomain | null {
  let minMs: number | null = null;
  let maxMs: number | null = null;
  for (const d of dates) {
    if (!d) continue;
    const ms = instantMs(d);
    if (Number.isNaN(ms)) continue;
    if (minMs === null || ms < minMs) minMs = ms;
    if (maxMs === null || ms > maxMs) maxMs = ms;
  }
  if (minMs === null || maxMs === null) return null;
  return { minMs, maxMs };
}

export function dateToX(dateIso: string | null | undefined, domain: DateDomain, pixelWidth: number): number | null {
  if (!dateIso) return null;
  const ms = instantMs(dateIso);
  if (Number.isNaN(ms)) return null;

  const span = Math.max(1, domain.maxMs - domain.minMs);
  const clampedMs = Math.min(Math.max(ms, domain.minMs), domain.maxMs);
  return ((clampedMs - domain.minMs) / span) * pixelWidth;
}

/**
 * Pixels back to whole days: the inverse of dateToX, for dragging a bar.
 *
 * Added here rather than beside the gesture because it is the same mapping
 * read the other way, and a second module computing the scale independently
 * is how a drag ends up disagreeing with the bar it is dragging.
 *
 * Whole days because that is what a schedule moves in - a drag resolves to a
 * date, and a fractional one would land on a constraint carrying a time the
 * user never chose.
 */
export function pixelsToDays(dx: number, domain: DateDomain, pixelWidth: number): number {
  const span = Math.max(1, domain.maxMs - domain.minMs);
  return Math.round((dx / Math.max(1, pixelWidth)) * (span / 86_400_000));
}
