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

export function computeDateDomain(dates: Array<string | null | undefined>): DateDomain | null {
  let minMs: number | null = null;
  let maxMs: number | null = null;
  for (const d of dates) {
    if (!d) continue;
    const ms = new Date(d).getTime();
    if (Number.isNaN(ms)) continue;
    if (minMs === null || ms < minMs) minMs = ms;
    if (maxMs === null || ms > maxMs) maxMs = ms;
  }
  if (minMs === null || maxMs === null) return null;
  return { minMs, maxMs };
}

export function dateToX(dateIso: string | null | undefined, domain: DateDomain, pixelWidth: number): number | null {
  if (!dateIso) return null;
  const ms = new Date(dateIso).getTime();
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
