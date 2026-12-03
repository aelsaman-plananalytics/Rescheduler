import { describe, expect, it } from "vitest";
import { computeDateDomain, dateToX } from "../table/dateScale";
import { MIN_BAR_PCT, barBox, datePercent, domainDays, extendDomainToFill, thinTicks } from "./printGeometry";

const YEAR = computeDateDomain(["2026-01-01", "2026-12-31"])!;

describe("datePercent", () => {
  it("puts the domain ends at 0 and 100", () => {
    expect(datePercent("2026-01-01", YEAR)).toBe(0);
    expect(datePercent("2026-12-31", YEAR)).toBeCloseTo(100, 6);
  });

  it("is page-size independent by construction", () => {
    // The whole reason this module exists: one number, valid on any paper.
    expect(datePercent("2026-07-02", YEAR)).toBeCloseTo(50, 0);
  });

  it("returns null for a missing or unparseable date rather than 0", () => {
    // 0 would render a bar pinned to the left edge, which is a specific and
    // wrong claim ("starts at project start").
    expect(datePercent(null, YEAR)).toBeNull();
    expect(datePercent(undefined, YEAR)).toBeNull();
    expect(datePercent("not-a-date", YEAR)).toBeNull();
  });

  it("clamps a date outside the domain instead of going negative or past 100", () => {
    expect(datePercent("2020-01-01", YEAR)).toBe(0);
    expect(datePercent("2030-01-01", YEAR)).toBeCloseTo(100, 6);
  });
});

describe("barBox", () => {
  it("gives left and width as percentages", () => {
    const box = barBox("2026-01-01", "2026-07-02", YEAR)!;
    expect(box.leftPct).toBe(0);
    expect(box.widthPct).toBeCloseTo(50, 0);
  });

  it("keeps relative durations honest - a twice-as-long activity is twice as wide", () => {
    // Exact day counts, not calendar months: Feb-to-Mar is 28 days and
    // Jun-to-Aug is 61, so month names would make this assert 2.18.
    const thirtyDays = barBox("2026-03-01", "2026-03-31", YEAR)!;
    const sixtyDays = barBox("2026-06-01", "2026-07-31", YEAR)!;
    expect(sixtyDays.widthPct / thirtyDays.widthPct).toBeCloseTo(2, 6);
  });

  it("floors a one-day bar so it does not print as an invisible row", () => {
    // ~0.27% of a year unfloored, which rounds to nothing on paper and reads
    // as missing data rather than as a short activity.
    const box = barBox("2026-06-01", "2026-06-02", YEAR)!;
    expect(box.widthPct).toBe(MIN_BAR_PCT);
  });

  it("keeps a floored bar at the very end inside the cell", () => {
    // Otherwise one late milestone overhangs the timeline and costs an extra
    // sheet of paper.
    const box = barBox("2026-12-31", "2026-12-31", YEAR)!;
    expect(box.leftPct + box.widthPct).toBeLessThanOrEqual(100.0001);
  });

  it("never returns a negative left edge", () => {
    const box = barBox("2020-01-01", "2020-01-02", YEAR)!;
    expect(box.leftPct).toBeGreaterThanOrEqual(0);
  });

  it("returns null when either date is missing", () => {
    expect(barBox(null, "2026-06-01", YEAR)).toBeNull();
    expect(barBox("2026-06-01", null, YEAR)).toBeNull();
    expect(barBox(null, null, YEAR)).toBeNull();
  });
});

describe("thinTicks", () => {
  const ticks = Array.from({ length: 40 }, (_, i) => i);

  it("returns everything when it already fits", () => {
    expect(thinTicks([1, 2, 3], 8)).toEqual([1, 2, 3]);
  });

  it("thins down to at most the requested count", () => {
    expect(thinTicks(ticks, 8).length).toBeLessThanOrEqual(8);
  });

  it("always keeps the first tick, so the ruler starts labelled", () => {
    expect(thinTicks(ticks, 8)[0]).toBe(0);
  });

  it("keeps an even spread rather than a clump", () => {
    const kept = thinTicks(ticks, 8);
    const gaps = kept.slice(1).map((t, i) => t - kept[i]);
    expect(new Set(gaps).size).toBe(1);
  });

  it("handles empty input and a zero budget without throwing", () => {
    expect(thinTicks([], 8)).toEqual([]);
    expect(thinTicks(ticks, 0)).toEqual([]);
  });
});

describe("extendDomainToFill", () => {
  const THREE_MONTHS = computeDateDomain(["2026-07-01", "2026-09-20"])!;

  it("extends the axis in proportion to the slack in the column", () => {
    // 81 days of bars in a column twice as wide should mean an axis covering
    // twice as long - so the ruler keeps going instead of stopping dead.
    const extended = extendDomainToFill(THREE_MONTHS, 243, 486);
    expect(domainDays(extended)).toBeCloseTo(domainDays(THREE_MONTHS) * 2, 1);
  });

  it("keeps the start fixed and only adds time at the end", () => {
    const extended = extendDomainToFill(THREE_MONTHS, 243, 583);
    expect(extended.minMs).toBe(THREE_MONTHS.minMs);
    expect(extended.maxMs).toBeGreaterThan(THREE_MONTHS.maxMs);
  });

  it("puts a bar at the same fraction across the chart as the viewer does", () => {
    // The property that makes this the right fix rather than a compromise:
    // on screen a 44-day bar at 3px/day covers 132px of a 583px column, or
    // 22.6%. Printed against the extended axis it must cover the same share.
    const barsPx = domainDays(THREE_MONTHS) * 3;
    const columnPx = 583;
    const extended = extendDomainToFill(THREE_MONTHS, barsPx, columnPx);
    const screenFraction = (44 * 3) / columnPx;
    const printedPct = datePercent("2026-08-14", extended)!; // 44 days in
    expect(printedPct / 100).toBeCloseTo(screenFraction, 2);
  });

  it("leaves the domain alone once the bars already fill the column", () => {
    // Screen is scrolling at that point and paper cannot, so the schedule is
    // fitted to the page - the one case print must differ from the viewer.
    expect(extendDomainToFill(THREE_MONTHS, 583, 583)).toEqual(THREE_MONTHS);
    expect(extendDomainToFill(THREE_MONTHS, 2430, 583)).toEqual(THREE_MONTHS);
  });

  it("does not divide by zero on a dateless or unmeasured chart", () => {
    expect(extendDomainToFill(THREE_MONTHS, 0, 583)).toEqual(THREE_MONTHS);
  });

  it("does not depend on the browser window, only on the ratio", () => {
    // The flaw in the previous approach: a wider window shrank the printed
    // chart. Here the same ratio gives the same axis whatever the absolutes.
    const a = extendDomainToFill(THREE_MONTHS, 243, 486);
    const b = extendDomainToFill(THREE_MONTHS, 486, 972);
    expect(a).toEqual(b);
  });
});

describe("extending the axis preserves pixel-for-pixel bar geometry", () => {
  const THREE_MONTHS = computeDateDomain(["2026-07-01", "2026-09-20"])!;

  it("puts a bar on exactly the pixel it occupied before the axis was extended", () => {
    // The invariant the whole approach rests on, and the reason the viewer
    // could adopt it without moving a single bar: widening the drawing area
    // and lengthening the domain in the same proportion cancel out.
    for (const pxPerDay of [1, 3, 10, 30]) {
      const barsOnlyPx = domainDays(THREE_MONTHS) * pxPerDay;
      const columnPx = Math.max(barsOnlyPx, 1058, 200);
      const extended = extendDomainToFill(THREE_MONTHS, barsOnlyPx, columnPx);

      for (const date of ["2026-07-01", "2026-08-01", "2026-09-14", "2026-09-20"]) {
        const before = dateToX(date, THREE_MONTHS, barsOnlyPx)!;
        const after = dateToX(date, extended, columnPx)!;
        expect(after).toBeCloseTo(before, 6);
      }
    }
  });

  it("keeps the density at exactly the zoom's pixels per day", () => {
    const pxPerDay = 3;
    const barsOnlyPx = domainDays(THREE_MONTHS) * pxPerDay;
    const columnPx = 1058;
    const extended = extendDomainToFill(THREE_MONTHS, barsOnlyPx, columnPx);
    // 31 days from the domain start must be 31 * 3 = 93px, whatever the
    // column width - "Days is 30 real pixels per day" is the guarantee.
    expect(dateToX("2026-08-01", extended, columnPx)).toBeCloseTo(31 * pxPerDay, 6);
  });

  it("makes the axis span the full drawing width", () => {
    const barsOnlyPx = domainDays(THREE_MONTHS) * 3;
    const columnPx = 1058;
    const extended = extendDomainToFill(THREE_MONTHS, barsOnlyPx, columnPx);
    // The end of the axis is the end of the column - which is what stops the
    // ruler ending part way across with blank space after it. The full
    // timestamp, not a date: truncating to a day loses up to a day's worth of
    // pixels and would make this look like a 2px bug in the code.
    expect(dateToX(new Date(extended.maxMs).toISOString(), extended, columnPx)).toBeCloseTo(columnPx, 6);
  });
});
