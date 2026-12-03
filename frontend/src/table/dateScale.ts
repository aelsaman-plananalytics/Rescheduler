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
