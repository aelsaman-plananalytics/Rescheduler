/**
 * Turning dates into pixels.
 *
 * Kept apart from the chart itself because this is the only arithmetic in the
 * view, and arithmetic is worth testing on its own. Nothing here schedules
 * anything - it places dates that the pass has already decided.
 */

import type { Activity } from "./types";

export const MS_PER_DAY = 86_400_000;

export interface Scale {
  start: Date;
  end: Date;
  pxPerDay: number;
  width: number;
}

export interface MonthTick {
  key: string;
  label: string;
  x: number;
  width: number;
}

const MONTHS = new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit" });

function atMidnight(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

/**
 * The span the chart covers, padded to whole months at each end so the axis
 * starts and finishes on a label rather than mid-month.
 */
export function buildScale(activities: Activity[], pxPerDay: number): Scale | null {
  const dates: number[] = [];
  for (const a of activities) {
    if (a.early_start) dates.push(new Date(a.early_start).getTime());
    if (a.early_finish) dates.push(new Date(a.early_finish).getTime());
  }
  if (dates.length === 0) return null;

  const first = new Date(Math.min(...dates));
  const last = new Date(Math.max(...dates));
  const start = new Date(first.getFullYear(), first.getMonth(), 1);
  const end = new Date(last.getFullYear(), last.getMonth() + 1, 1);

  return {
    start,
    end,
    pxPerDay,
    width: Math.max(1, days(start, end) * pxPerDay),
  };
}

export function days(from: Date, to: Date): number {
  return (atMidnight(to).getTime() - atMidnight(from).getTime()) / MS_PER_DAY;
}

/** Where a date sits, in pixels from the left edge of the chart. */
export function xOf(scale: Scale, iso: string | null): number | null {
  if (!iso) return null;
  const at = new Date(iso);
  const whole = days(scale.start, at) * scale.pxPerDay;
  // Keep the time of day, so a finish at 16:00 does not land on the same
  // pixel as the next morning's 08:00 start.
  const intoDay = (at.getHours() * 60 + at.getMinutes()) / (24 * 60);
  return whole + intoDay * scale.pxPerDay;
}

export interface Bar {
  x: number;
  width: number;
  isMilestone: boolean;
}

/**
 * A bar never renders thinner than a couple of pixels: a one-day activity on
 * a zoomed-out chart would otherwise vanish, and an activity you cannot see is
 * worse than one drawn slightly too wide.
 */
export function barOf(scale: Scale, activity: Activity, minWidth = 3): Bar | null {
  const x = xOf(scale, activity.early_start);
  const end = xOf(scale, activity.early_finish);
  if (x === null || end === null) return null;
  const isMilestone =
    activity.task_type === "TT_Mile" || activity.task_type === "TT_FinMile";
  return { x, width: isMilestone ? 0 : Math.max(minWidth, end - x), isMilestone };
}

export function monthTicks(scale: Scale): MonthTick[] {
  const ticks: MonthTick[] = [];
  const cursor = new Date(scale.start);
  while (cursor < scale.end) {
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    const x = days(scale.start, cursor) * scale.pxPerDay;
    const width = days(cursor, next) * scale.pxPerDay;
    ticks.push({
      key: `${cursor.getFullYear()}-${cursor.getMonth()}`,
      label: MONTHS.format(cursor),
      x,
      width,
    });
    cursor.setTime(next.getTime());
  }
  return ticks;
}

export const ZOOMS = [
  { label: "Year", pxPerDay: 1.4 },
  { label: "Quarter", pxPerDay: 4 },
  { label: "Month", pxPerDay: 12 },
] as const;
