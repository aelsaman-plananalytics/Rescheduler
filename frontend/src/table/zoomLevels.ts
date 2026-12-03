/**
 * Time-scale zoom (development-phases.md Phase 5). All zoom levels share
 * the same underlying unit - pixels per day - rather than switching date
 * math per level (weeks/months/quarters are not literally different units
 * here, just coarser pixels-per-day settings). This keeps bar positioning
 * identical in shape across every zoom level (dateToX + a real pixel
 * width), with zoom only ever changing that one scaling knob.
 */

import type { DateDomain } from "./dateScale";

export const ZOOM_LEVELS: Record<string, number> = {
  Days: 30,
  Weeks: 10,
  Months: 3,
  Quarters: 1,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Total pixel width the Timeline column needs at a given zoom level, so
 * its content can be wider than the visible viewport (enabling horizontal
 * scroll) rather than always being squeezed to fit. */
export function computeTimelineWidth(domain: DateDomain, pixelsPerDay: number, minWidth = 200): number {
  const totalDays = (domain.maxMs - domain.minMs) / MS_PER_DAY;
  return Math.max(minWidth, Math.round(totalDays * pixelsPerDay));
}
