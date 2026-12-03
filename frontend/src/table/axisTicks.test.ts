import { describe, expect, test } from "vitest";
import { computeAxisTicks, printAxisZoom, selectLabeledTicks } from "./axisTicks";
import type { DateDomain } from "./dateScale";

function domainOf(startIso: string, endIso: string): DateDomain {
  return { minMs: new Date(startIso).getTime(), maxMs: new Date(endIso).getTime() };
}

describe("computeAxisTicks", () => {
  test("Quarters zoom over a full year produces one tick per quarter, in range", () => {
    const domain = domainOf("2026-01-01", "2026-12-31");
    const ticks = computeAxisTicks(domain, "Quarters", 1000);
    expect(ticks.map((t) => t.label)).toEqual(["Q1 2026", "Q2 2026", "Q3 2026", "Q4 2026"]);
    for (const t of ticks) {
      expect(t.x).toBeGreaterThanOrEqual(0);
      expect(t.x).toBeLessThanOrEqual(1000);
    }
  });

  test("Months zoom over a full year produces one tick per calendar month", () => {
    const domain = domainOf("2026-01-01", "2026-12-31");
    const ticks = computeAxisTicks(domain, "Months", 1200);
    expect(ticks).toHaveLength(12);
    expect(ticks[0].label).toBe("Jan 2026");
    expect(ticks[11].label).toBe("Dec 2026");
  });

  test("Weeks zoom starts ticks on a Monday", () => {
    // 2026-03-04 is a Wednesday
    const domain = domainOf("2026-03-04", "2026-03-25");
    const ticks = computeAxisTicks(domain, "Weeks", 400);
    // first Monday on/before 2026-03-04 is 2026-03-02
    expect(ticks[0].label).toBe("Mar 2");
  });

  test("Days zoom produces one tick per calendar day, labeled with the weekday", () => {
    const domain = domainOf("2026-06-01", "2026-06-05");
    const ticks = computeAxisTicks(domain, "Days", 500);
    // 2026-06-01 is a Monday
    expect(ticks.map((t) => t.label)).toEqual(["Mon Jun 1", "Tue Jun 2", "Wed Jun 3", "Thu Jun 4", "Fri Jun 5"]);
  });

  test("a domain crossing a year boundary carries the right year per tick", () => {
    const domain = domainOf("2026-11-01", "2027-02-01");
    const ticks = computeAxisTicks(domain, "Months", 400);
    expect(ticks.map((t) => t.label)).toEqual(["Nov 2026", "Dec 2026", "Jan 2027", "Feb 2027"]);
  });

  test("a single-day domain does not infinite-loop and returns at least one tick", () => {
    const domain = domainOf("2026-06-01", "2026-06-01");
    const ticks = computeAxisTicks(domain, "Days", 200);
    expect(ticks.length).toBeGreaterThanOrEqual(1);
  });

  test("reproduces the reported bug: Days zoom over a long real schedule packs ticks closer than a label is wide", () => {
    // ~1.5 years at Days zoom (30px/day) - exactly the real case that
    // rendered as overlapping garbled text ("1May 1May 1May...").
    const domain = domainOf("2026-05-01", "2027-12-01");
    const pixelWidth = 30 * 580; // ~580 days * 30px/day, matching ZOOM_LEVELS.Days
    const ticks = computeAxisTicks(domain, "Days", pixelWidth);
    // one raw tick per day - this is correct for gridlines, and is exactly
    // why rendering a label on every single one overlaps.
    expect(ticks.length).toBeGreaterThan(500 - 1);
    const consecutiveGaps = ticks.slice(1).map((t, i) => t.x - ticks[i].x);
    expect(Math.min(...consecutiveGaps)).toBeLessThan(60);
  });
});

describe("selectLabeledTicks", () => {
  test("keeps every tick when they're already spaced far enough apart", () => {
    const ticks = [
      { x: 0, label: "a", isPeriodStart: true },
      { x: 100, label: "b", isPeriodStart: true },
      { x: 200, label: "c", isPeriodStart: true },
    ];
    expect(selectLabeledTicks(ticks, 60)).toEqual(ticks);
  });

  test("drops ticks closer than minSpacingPx to the last kept one - fixes the Days-zoom overlap bug", () => {
    // 10 ticks 10px apart - the exact shape of the reported bug (30px/day
    // ticks with ~35-40px-wide labels like "May 1").
    const ticks = Array.from({ length: 10 }, (_, i) => ({ x: i * 10, label: `d${i}`, isPeriodStart: true }));
    const kept = selectLabeledTicks(ticks, 60);
    expect(kept.map((t) => t.x)).toEqual([0, 60]);
  });

  test("always keeps the first tick regardless of spacing", () => {
    const ticks = [
      { x: 5, label: "a", isPeriodStart: true },
      { x: 10, label: "b", isPeriodStart: true },
    ];
    expect(selectLabeledTicks(ticks, 60)[0]).toEqual({ x: 5, label: "a", isPeriodStart: true });
  });

  test("an empty tick list returns an empty list, not an error", () => {
    expect(selectLabeledTicks([], 60)).toEqual([]);
  });
});

describe("a schedule that starts mid-period", () => {
  // The reported bug: the ruler read "Q2 2026, Q4 2026" with Q3 2026 missing,
  // so Q2 appeared twice as wide as every other quarter.
  const MID_QUARTER = domainOf("2026-05-18", "2027-12-20");

  test("flags the leading partial period as not a real period start", () => {
    const ticks = computeAxisTicks(MID_QUARTER, "Quarters", 1000);
    // Q2 2026 began on 1 April, before the schedule does.
    expect(ticks[0].label).toBe("Q2 2026");
    expect(ticks[0].isPeriodStart).toBe(false);
    expect(ticks[0].x).toBe(0);
    // Q3 2026 begins on 1 July, which is inside the schedule.
    expect(ticks[1].label).toBe("Q3 2026");
    expect(ticks[1].isPeriodStart).toBe(true);
  });

  test("flags every tick as a real period start when the schedule starts on a boundary", () => {
    const onBoundary = domainOf("2026-04-01", "2027-12-20");
    const ticks = computeAxisTicks(onBoundary, "Quarters", 1000);
    expect(ticks.every((t) => t.isPeriodStart)).toBe(true);
  });

  test("keeps the exact boundary rather than the clamped label when they collide", () => {
    // Narrow enough that Q2's clamped label at x=0 and Q3's real one crowd
    // each other - the situation that dropped Q3.
    const ticks = computeAxisTicks(MID_QUARTER, "Quarters", 420);
    const labels = selectLabeledTicks(ticks).map((t) => t.label);
    expect(labels).toContain("Q3 2026");
    expect(labels[0]).toBe("Q3 2026");
  });

  test("leaves no gap in the sequence of labelled quarters", () => {
    const ticks = computeAxisTicks(MID_QUARTER, "Quarters", 1200);
    const labels = selectLabeledTicks(ticks).map((t) => t.label);
    // Whatever survives thinning must be consecutive - a missing quarter in
    // the middle is what made one look double-width.
    const order = ["Q2 2026", "Q3 2026", "Q4 2026", "Q1 2027", "Q2 2027", "Q3 2027", "Q4 2027"];
    const positions = labels.map((l) => order.indexOf(l));
    expect(positions.every((p, i) => i === 0 || p === positions[i - 1] + 1)).toBe(true);
  });

  test("still keeps both labels when there is room for them", () => {
    const ticks = computeAxisTicks(MID_QUARTER, "Quarters", 4000);
    const labels = selectLabeledTicks(ticks).map((t) => t.label);
    expect(labels.slice(0, 3)).toEqual(["Q2 2026", "Q3 2026", "Q4 2026"]);
  });

  test("does not let a real boundary displace another real boundary", () => {
    // The replacement rule must only ever swap out a clamped partial, never
    // thin out a genuine tick that thinning had correctly kept.
    const ticks = computeAxisTicks(MID_QUARTER, "Quarters", 200);
    const kept = selectLabeledTicks(ticks);
    for (let i = 1; i < kept.length; i++) {
      expect(kept[i].x - kept[i - 1].x).toBeGreaterThanOrEqual(70);
    }
  });

  test("applies the same rule at Months zoom", () => {
    const midMonth = domainOf("2026-05-18", "2026-12-31");
    const ticks = computeAxisTicks(midMonth, "Months", 1000);
    expect(ticks[0].label).toBe("May 2026");
    expect(ticks[0].isPeriodStart).toBe(false);
    expect(ticks[1].isPeriodStart).toBe(true);
  });
});

describe("floating-point tick spacing", () => {
  test("keeps evenly spaced labels that land a hair under the minimum", () => {
    // The reported bug: at Weeks zoom every tick is 7 days apart, but the
    // pixel arithmetic produced 69.99999997 instead of 70. A hard >= dropped
    // exactly one label, and the ruler read "... Aug 10, Aug 17, Aug 31 ..."
    // with Aug 24 missing and Aug 17 apparently spanning two weeks.
    const ticks = Array.from({ length: 8 }, (_, i) => ({
      x: i * (70 - 3e-8),
      label: `w${i}`,
      isPeriodStart: true,
    }));
    expect(selectLabeledTicks(ticks, 70).map((t) => t.label)).toEqual(ticks.map((t) => t.label));
  });

  test("still drops labels that are genuinely too close", () => {
    // The tolerance must not become a licence to overlap - 10px apart is a
    // real collision, not arithmetic noise.
    const ticks = Array.from({ length: 8 }, (_, i) => ({ x: i * 10, label: `d${i}`, isPeriodStart: true }));
    expect(selectLabeledTicks(ticks, 70).map((t) => t.x)).toEqual([0, 70]);
  });

  test("does not drop a label sitting just inside the tolerance", () => {
    const ticks = [
      { x: 0, label: "a", isPeriodStart: true },
      { x: 69.6, label: "b", isPeriodStart: true },
    ];
    expect(selectLabeledTicks(ticks, 70)).toHaveLength(2);
  });

  test("drops a label clearly outside the tolerance", () => {
    const ticks = [
      { x: 0, label: "a", isPeriodStart: true },
      { x: 68, label: "b", isPeriodStart: true },
    ];
    expect(selectLabeledTicks(ticks, 70)).toHaveLength(1);
  });

  test("a uniform ruler never loses a single interior label", () => {
    // The symptom generalised: whatever the spacing, the kept labels must be
    // a contiguous run from the start, never a sequence with one hole in it.
    for (const spacing of [70, 70 - 1e-9, 70.0001, 71, 140]) {
      const ticks = Array.from({ length: 12 }, (_, i) => ({ x: i * spacing, label: `t${i}`, isPeriodStart: true }));
      const kept = selectLabeledTicks(ticks, 70).map((t) => t.label);
      const indexes = kept.map((l) => Number(l.slice(1)));
      const step = indexes.length > 1 ? indexes[1] - indexes[0] : 1;
      expect(indexes.every((n, i) => n === indexes[0] + i * step)).toBe(true);
    }
  });
});

describe("printAxisZoom", () => {
  test("a seven-year programme prints quarters, not days", () => {
    // The bug this exists for: at Days zoom computeAxisTicks stops at its
    // MAX_TICKS guard after 500 days, so four fifths of a printed seven-year
    // chart came out with no gridlines and no dates under correct bars.
    const domain = domainOf("2025-01-09", "2031-12-07");
    expect(printAxisZoom(domain)).toBe("Quarters");
  });

  test("the chosen level actually spans the whole domain", () => {
    // The guarantee that matters, stated directly rather than via the level
    // name: the last tick reaches the end of the programme.
    const domain = domainOf("2025-01-09", "2031-12-07");
    const ticks = computeAxisTicks(domain, printAxisZoom(domain), 100);
    const last = ticks[ticks.length - 1];
    expect(last.x).toBeGreaterThan(95);
    expect(ticks.length).toBeLessThanOrEqual(60);
  });

  test("a short programme still prints days", () => {
    // Coarsening is a response to length, not a blanket preference - a
    // three-week job printed in quarters would be one tick and no timescale.
    expect(printAxisZoom(domainOf("2026-03-01", "2026-03-21"))).toBe("Days");
  });

  test("picks the finest level that fits, at each boundary", () => {
    expect(printAxisZoom(domainOf("2026-01-01", "2026-02-25"))).toBe("Days"); // 55d
    expect(printAxisZoom(domainOf("2026-01-01", "2026-06-01"))).toBe("Weeks"); // 151d
    expect(printAxisZoom(domainOf("2026-01-01", "2029-01-01"))).toBe("Months"); // ~3y
  });

  test("never truncates, however long the programme", () => {
    // A 40-year domain is past the coarsest axis there is; it must still
    // produce a ruler that reaches the end rather than stopping.
    const domain = domainOf("2000-01-01", "2040-01-01");
    const ticks = computeAxisTicks(domain, printAxisZoom(domain), 100);
    expect(ticks[ticks.length - 1].x).toBeGreaterThan(95);
  });

  test("the screen's zoom does not affect it", () => {
    // printAxisZoom takes no zoom level by design: the sheet's axis is a
    // function of the programme and the page, never of how the reader
    // happens to have the scrolling chart set.
    const domain = domainOf("2025-01-09", "2031-12-07");
    expect(printAxisZoom(domain)).toBe(printAxisZoom(domain));
    expect(printAxisZoom.length).toBeLessThanOrEqual(2);
  });
});
