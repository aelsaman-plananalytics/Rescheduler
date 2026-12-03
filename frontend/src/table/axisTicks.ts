/**
 * Date-scale ruler for the Timeline column (usability gap: the Gantt had
 * bars but nothing telling you which dates they sit under beyond reading
 * the pinned Start/Finish text columns per row). One tick per natural
 * period for the current zoom level - day/week/month/quarter - not a
 * fixed pixel interval, since "zoom" is fundamentally about which period
 * is the natural reading unit at that level, the same reasoning
 * ZOOM_LEVELS already applies to bar density. Positions reuse dateToX
 * rather than duplicating the domain-to-pixel math.
 */

import { dateToX, type DateDomain } from "./dateScale";

export interface AxisTick {
  x: number;
  label: string;
  /**
   * True when this tick sits on the real start of its period, false when the
   * period began before the schedule does.
   *
   * The distinction exists because a schedule rarely starts on a quarter or
   * month boundary. The period containing the first activity started earlier,
   * so its boundary lies outside the domain and dateToX clamps it to x=0 -
   * producing a tick labelled "Q2 2026" sitting directly on top of a bar that
   * starts in May. The label is still worth showing (it names the leading
   * partial period), but it is not an exact position, and when it competes for
   * space with a real boundary the real one has to win. See
   * selectLabeledTicks.
   */
  isPeriodStart: boolean;
}

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const QUARTER_LABELS = ["Q1", "Q2", "Q3", "Q4"];
/** getUTCDay()-indexed (0 = Sunday) - only "Days" zoom labels use this.
 * Weeks/Months/Quarters ticks mark the start of a longer period, where a
 * weekday name isn't the useful part of the label; "Days" zoom is the one
 * level fine enough that recognizing a specific day without cross-
 * referencing a calendar actually matters. */
const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function startOfDay(ms: number): Date {
  const d = new Date(ms);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function startOfWeek(ms: number): Date {
  const d = startOfDay(ms);
  const daysSinceMonday = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - daysSinceMonday);
  return d;
}

function startOfMonth(ms: number): Date {
  const d = startOfDay(ms);
  d.setUTCDate(1);
  return d;
}

function startOfQuarter(ms: number): Date {
  const d = startOfMonth(ms);
  d.setUTCMonth(Math.floor(d.getUTCMonth() / 3) * 3);
  return d;
}

/** A hard cap on tick count, not a UX feature - a pathologically large
 * domain at a fine zoom level (e.g. "Days" over several years) should
 * render densely-packed labels, the same inherent tradeoff dense bars
 * already have at that zoom level, rather than loop unbounded. */
const MAX_TICKS = 500;

/**
 * Roughly how many gridlines a printed timeline can carry before they stop
 * being gridlines and become a grey fill.
 *
 * A count rather than a spacing, for the same reason printGeometry works in
 * percentages: at print time the pixel width belongs to the browser and the
 * paper, not to us.
 */
const MAX_PRINTED_TICKS = 60;

/** Coarsest-first, so the search below can stop at the first level that fits
 * and get the finest one that does. */
const ZOOM_BY_COARSENESS = ["Days", "Weeks", "Months", "Quarters"] as const;

const APPROX_DAYS_PER_TICK: Record<string, number> = {
  Days: 1,
  Weeks: 7,
  Months: 30.44,
  Quarters: 91.3,
};

/**
 * The zoom level a printed sheet should draw its axis at, chosen from the
 * programme's length rather than inherited from the screen.
 *
 * **This is what makes the printed chart span the whole programme.** The
 * screen's zoom is a reading choice on a chart that scrolls; paper does not
 * scroll, so the same choice becomes a statement about how much of the
 * schedule gets a timescale at all. At "Days" over a seven-year programme
 * `computeAxisTicks` hits its MAX_TICKS guard after 500 days and simply stops
 * - on screen that is 15,000px to the right and nobody finds it, but printed,
 * the whole span is on one page and four fifths of the chart comes out with
 * no gridlines and no dates under perfectly correct bars.
 *
 * So the sheet picks the finest level whose ticks fit the page. A seven-year
 * programme prints quarters however the screen is zoomed; a six-week one
 * prints days. The bars do not move - they are positioned from the domain,
 * which is unchanged - only the ruler beneath them becomes one that fits.
 */
export function printAxisZoom(domain: DateDomain, maxTicks = MAX_PRINTED_TICKS): string {
  const spanDays = (domain.maxMs - domain.minMs) / (24 * 60 * 60 * 1000);
  for (const level of ZOOM_BY_COARSENESS) {
    if (spanDays / APPROX_DAYS_PER_TICK[level] <= maxTicks) return level;
  }
  // Longer than ~15 years: quarters is the coarsest axis there is, and
  // thinTicks still keeps the labels legible.
  return "Quarters";
}

export function computeAxisTicks(domain: DateDomain, zoomLevel: string, pixelWidth: number): AxisTick[] {
  let cursor: Date;
  let step: (d: Date) => Date;
  let label: (d: Date) => string;

  if (zoomLevel === "Days") {
    cursor = startOfDay(domain.minMs);
    step = (d) => {
      const n = new Date(d);
      n.setUTCDate(n.getUTCDate() + 1);
      return n;
    };
    label = (d) => `${WEEKDAY_LABELS[d.getUTCDay()]} ${MONTH_LABELS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  } else if (zoomLevel === "Weeks") {
    cursor = startOfWeek(domain.minMs);
    step = (d) => {
      const n = new Date(d);
      n.setUTCDate(n.getUTCDate() + 7);
      return n;
    };
    label = (d) => `${MONTH_LABELS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  } else if (zoomLevel === "Months") {
    cursor = startOfMonth(domain.minMs);
    step = (d) => {
      const n = new Date(d);
      n.setUTCMonth(n.getUTCMonth() + 1);
      return n;
    };
    label = (d) => `${MONTH_LABELS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  } else {
    cursor = startOfQuarter(domain.minMs);
    step = (d) => {
      const n = new Date(d);
      n.setUTCMonth(n.getUTCMonth() + 3);
      return n;
    };
    label = (d) => `${QUARTER_LABELS[Math.floor(d.getUTCMonth() / 3)]} ${d.getUTCFullYear()}`;
  }

  const ticks: AxisTick[] = [];
  let count = 0;
  while (cursor.getTime() <= domain.maxMs && count < MAX_TICKS) {
    const x = dateToX(cursor.toISOString().slice(0, 10), domain, pixelWidth);
    if (x !== null) {
      ticks.push({ x, label: label(cursor), isPeriodStart: cursor.getTime() >= domain.minMs });
    }
    cursor = step(cursor);
    count++;
  }
  return ticks;
}

/** Slack on the minimum-spacing comparison, in pixels. See selectLabeledTicks
 * for the failure it prevents. Deliberately well under a pixel of visual
 * effect and well over the arithmetic error it absorbs. */
const LABEL_SPACING_TOLERANCE_PX = 0.5;

/** One tick per natural period is correct for gridlines (thin 1px lines
 * never visually overlap, however dense), but a real schedule at "Days"
 * zoom can pack ticks closer together than a label like "Mon Jul 1" is
 * wide - rendering every one garbles into overlapping text. Labels are
 * thinned to a minimum legible spacing; gridlines (computeAxisTicks' raw
 * output) are left untouched, so the ruler stays fine-grained while only
 * the text on it backs off enough to stay readable. 70px (not 60) since
 * adding the weekday prefix to "Days" labels made them longer. */
export function selectLabeledTicks(ticks: AxisTick[], minSpacingPx = 70): AxisTick[] {
  const kept: AxisTick[] = [];
  for (const tick of ticks) {
    const previous = kept[kept.length - 1];
    // Compared with a sub-pixel tolerance rather than exactly. Tick positions
    // are floating point - the domain span is a rounded millisecond count
    // divided into a fractional pixel width - so evenly spaced periods can
    // come out 69.99999997px apart instead of 70. Against a hard `>=` that
    // dropped a single label from an otherwise uniform ruler, and because the
    // next tick was then measured from the *older* kept one it comfortably
    // cleared the threshold and everything after it survived. The result was
    // one period silently missing and its neighbour looking twice as wide as
    // every other - "Aug 17" appearing to span two weeks. Half a pixel cannot
    // cause the label overlap this function exists to prevent, so the
    // tolerance costs nothing.
    if (previous === undefined || tick.x - previous.x >= minSpacingPx - LABEL_SPACING_TOLERANCE_PX) {
      kept.push(tick);
      continue;
    }

    // Too close to the last kept label. Normally the later one is dropped -
    // but not when the label already kept is a clamped leading partial period
    // (isPeriodStart false) and this one is a real boundary. That case is not
    // rare, it is the common one: a schedule starting mid-quarter puts a
    // clamped label at x=0 and the first true boundary a short distance
    // after it, and dropping the boundary is what made a ruler read
    // "Q2 2026, Q4 2026" with Q3 silently missing and Q2 looking twice as
    // wide as every other quarter. The exact boundary is the more useful of
    // the two, so it replaces the approximate one rather than losing to it.
    if (!previous.isPeriodStart && tick.isPeriodStart) {
      kept[kept.length - 1] = tick;
    }
  }
  return kept;
}
