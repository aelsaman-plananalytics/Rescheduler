import { describe, expect, it } from "vitest";

import { barOf, buildScale, days, monthTicks, xOf, ZOOMS } from "./gantt";
import type { Activity } from "./types";

/**
 * The only arithmetic in the chart. A bar in the wrong place misreports a
 * schedule that is itself correct, which is the same failure the rest of this
 * project keeps guarding against - so it is tested apart from the drawing.
 */

function activity(over: Partial<Activity> = {}): Activity {
  return {
    task_id: "1",
    task_code: "A",
    task_name: "An activity",
    task_type: "TT_Task",
    status: "TK_NotStart",
    wbs_id: "w1",
    remaining_hours: 40,
    hours_per_day: 8,
    early_start: "2027-01-04T08:00:00",
    early_finish: "2027-01-08T16:00:00",
    total_float: 0,
    is_critical: false,
    constraint: null,
    constraint_date: null,
    ...over,
  };
}

const scale = buildScale([activity()], 10)!;

describe("the span the chart covers", () => {
  it("is padded to whole months so the axis starts on a label", () => {
    expect(scale.start).toEqual(new Date(2027, 0, 1));
    expect(scale.end).toEqual(new Date(2027, 1, 1));
    expect(scale.width).toBe(31 * 10);
  });

  it("covers every activity, not just the first", () => {
    const wide = buildScale(
      [
        activity({ early_start: "2027-01-04T08:00:00" }),
        activity({ early_finish: "2027-06-30T16:00:00" }),
      ],
      1,
    )!;
    expect(wide.start).toEqual(new Date(2027, 0, 1));
    expect(wide.end).toEqual(new Date(2027, 6, 1));
  });

  it("is nothing at all when no activity has dates", () => {
    expect(buildScale([activity({ early_start: null, early_finish: null })], 1)).toBeNull();
  });
});

describe("placing a date", () => {
  it("measures from the start of the span", () => {
    expect(xOf(scale, "2027-01-01T00:00:00")).toBe(0);
    expect(xOf(scale, "2027-01-11T00:00:00")).toBe(100);
  });

  it("keeps the time of day, so a finish is not the next morning's start", () => {
    const finish = xOf(scale, "2027-01-08T16:00:00")!;
    const nextStart = xOf(scale, "2027-01-11T08:00:00")!;
    expect(finish).toBeLessThan(nextStart);
    expect(finish).toBeCloseTo(70 + (16 / 24) * 10, 5);
  });

  it("has nowhere to put a missing date", () => {
    expect(xOf(scale, null)).toBeNull();
  });
});

describe("drawing a bar", () => {
  it("runs from the early start to the early finish", () => {
    const bar = barOf(scale, activity())!;
    expect(bar.x).toBeCloseTo(30 + (8 / 24) * 10, 5);
    expect(bar.width).toBeCloseTo(4 * 10 + (8 / 24) * 10, 5);
    expect(bar.isMilestone).toBe(false);
  });

  it("never draws a bar too thin to see", () => {
    const tiny = buildScale([activity()], ZOOMS[0].pxPerDay)!;
    const oneDay = activity({
      early_start: "2027-01-04T08:00:00",
      early_finish: "2027-01-04T16:00:00",
    });
    expect(barOf(tiny, oneDay)!.width).toBeGreaterThanOrEqual(3);
  });

  it("marks a milestone rather than giving it a width", () => {
    const bar = barOf(scale, activity({ task_type: "TT_FinMile" }))!;
    expect(bar.isMilestone).toBe(true);
    expect(bar.width).toBe(0);
  });

  it("draws nothing for an activity with no dates", () => {
    expect(barOf(scale, activity({ early_start: null }))).toBeNull();
  });
});

describe("the axis", () => {
  it("gives one tick per month, each as wide as that month", () => {
    const year = buildScale(
      [activity({ early_start: "2027-01-04T08:00:00", early_finish: "2027-03-31T16:00:00" })],
      2,
    )!;
    const ticks = monthTicks(year);
    expect(ticks.map((t) => t.label)).toEqual(["Jan 27", "Feb 27", "Mar 27"]);
    expect(ticks[0].width).toBe(31 * 2);
    expect(ticks[1].width).toBe(28 * 2);
    expect(ticks[1].x).toBe(31 * 2);
  });

  it("counts a leap February correctly", () => {
    const leap = buildScale(
      [activity({ early_start: "2028-02-01T08:00:00", early_finish: "2028-02-29T16:00:00" })],
      1,
    )!;
    expect(monthTicks(leap)[0].width).toBe(29);
  });
});

describe("days between", () => {
  it("ignores the time of day", () => {
    expect(days(new Date(2027, 0, 1, 23, 0), new Date(2027, 0, 2, 1, 0))).toBe(1);
  });
});
