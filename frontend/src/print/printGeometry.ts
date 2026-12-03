/**
 * Bar and tick positions for the printed sheet, expressed as percentages.
 *
 * Percentages rather than pixels, and that is the whole point of this module.
 * The first attempt at printing computed a pixel width for A4 landscape at
 * 96dpi and laid the chart out against it, which meant the output was correct
 * for exactly one paper size and silently wrong for every other - and could
 * not answer "fit it to whatever page we put it on" at all.
 *
 * With every position a percentage of the timeline cell, the browser resolves
 * the geometry against the real printable width at print time. A4, Letter, A3,
 * portrait, landscape, a changed margin: all fit by construction, with no
 * page-size constant anywhere in the code.
 */

import { dateToX, type DateDomain } from "../table/dateScale";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Extends the date axis rightwards so it fills the printed chart at the
 * viewer's own pixels-per-day, rather than stopping at the last activity.
 *
 * The problem this solves: the domain is computed from the activities, so it
 * ends the moment the last one does. On screen that is invisible - the
 * timeline column simply has slack to the right of the bars. Printed, the same
 * thing reads as the chart giving up half way across the page, with the
 * timescale stopping and an unexplained blank area after it. Time does not
 * stop when the work does, and the ruler should not either.
 *
 * The alternative, and the first thing tried, was to keep the short domain and
 * squeeze the chart into the same fraction of the page the bars occupy on
 * screen. That kept bar density honest but left the dead space, and it made
 * the printed layout depend on the browser window width - a wider window
 * meant a smaller chart on paper, which is indefensible.
 *
 * Extending the domain instead gets both: a bar lands at exactly the same
 * fraction across the chart as it does on screen (a 44-day bar at 3px/day in a
 * 583px column covers 23% either way), while the axis, its labels and its
 * gridlines run the full width. The extra span is real calendar time with no
 * work in it, which is a true statement about the schedule.
 *
 * Returns the domain unchanged when the bars already fill or overflow the
 * column - at that point the screen is scrolling, paper cannot, and fitting
 * the schedule to the page is the only option left.
 */
export function extendDomainToFill(domain: DateDomain, barsWidthPx: number, columnWidthPx: number): DateDomain {
  if (barsWidthPx <= 0 || columnWidthPx <= barsWidthPx) return domain;

  const spanMs = Math.max(1, domain.maxMs - domain.minMs);
  // How much wider the column is than the bars need, applied to the time span
  // rather than to the drawing - which is the whole point.
  const extended = Math.round(spanMs * (columnWidthPx / barsWidthPx));
  return { minMs: domain.minMs, maxMs: domain.minMs + extended };
}

/** Whole days the domain covers, for turning a pixels-per-day density into a
 * span. Exported for tests rather than inlined so the arithmetic that decides
 * how much empty calendar gets printed is checkable on its own. */
export function domainDays(domain: DateDomain): number {
  return (domain.maxMs - domain.minMs) / MS_PER_DAY;
}

/**
 * Where a date falls across the timeline, as a percentage of the cell.
 *
 * Always the full cell: keeping the printed chart at the viewer's density is
 * handled by extending the *domain* (see extendDomainToFill), not by drawing
 * into part of the cell. `widthPct` remains a parameter only so a caller can
 * measure against a notional width in tests.
 *
 * Null for a missing or unparseable date, which callers render as no bar
 * rather than as position 0 - a bar pinned to the left edge would read as
 * "starts at project start", which is a specific and wrong claim.
 */
export function datePercent(
  date: string | null | undefined,
  domain: DateDomain,
  widthPct: number = 100,
): number | null {
  // dateToX over a width in percent yields a percentage directly - the same
  // clamping and domain handling the screen uses, so the printed chart cannot
  // disagree with the screen about where a date sits.
  return dateToX(date, domain, widthPct);
}

/**
 * Smallest bar width, as a percentage.
 *
 * A one-day activity on a three-year programme is about 0.09% wide, which
 * rounds to nothing on paper and prints as an invisible row - the reader sees
 * a blank line and concludes the data is missing. A floor makes it a visible
 * tick instead. Chosen small enough that it does not visibly distort real
 * durations: at 0.4% it is under half a millimetre of overstatement on a
 * landscape sheet.
 */
export const MIN_BAR_PCT = 0.4;

export interface BarBox {
  leftPct: number;
  widthPct: number;
}

/**
 * Left edge and width for one bar, or null when either date is missing.
 *
 * Clamped so a floored narrow bar at the very end of the programme cannot
 * overhang the cell and force the table wider than the page - which is how a
 * single late milestone ends up costing a second sheet of paper.
 */
export function barBox(
  start: string | null | undefined,
  finish: string | null | undefined,
  domain: DateDomain,
  chartWidthPct: number = 100,
): BarBox | null {
  const from = datePercent(start, domain, chartWidthPct);
  const to = datePercent(finish, domain, chartWidthPct);
  if (from === null || to === null) return null;

  const widthPct = Math.max(MIN_BAR_PCT, to - from);
  // Clamped against the chart's own width, not the cell's, so a floored
  // narrow bar at the very end of the programme stays inside the chart rather
  // than poking into the slack beyond it.
  const leftPct = Math.min(from, chartWidthPct - widthPct);
  return { leftPct: Math.max(0, leftPct), widthPct };
}

/**
 * Ticks to label on the printed ruler, thinned to fit.
 *
 * Thinning is unavoidable and has to happen here rather than being inherited
 * from the screen: the screen's ruler was thinned against its own pixel width,
 * and reusing that set would either crowd a narrow printed chart into
 * overlapping text or leave a wide one almost unlabelled. Takes a target count
 * rather than a pixel spacing, because at print time the pixel width is not
 * known - that is the browser's business.
 */
export function thinTicks<T>(ticks: T[], maxLabels: number): T[] {
  if (maxLabels <= 0 || ticks.length === 0) return [];
  if (ticks.length <= maxLabels) return ticks;
  // Keep every nth, always including the first, so the ruler starts with a
  // labelled tick rather than an unexplained gap.
  const step = Math.ceil(ticks.length / maxLabels);
  return ticks.filter((_, index) => index % step === 0);
}
