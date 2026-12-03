import { describe, expect, test } from "vitest";
import { computeTimelineWidth, ZOOM_LEVELS } from "./zoomLevels";

describe("computeTimelineWidth", () => {
  const tenDaySpan = { minMs: new Date("2026-01-01").getTime(), maxMs: new Date("2026-01-11").getTime() };

  test("width scales with pixelsPerDay for the same domain", () => {
    expect(computeTimelineWidth(tenDaySpan, ZOOM_LEVELS.Days, 0)).toBe(10 * ZOOM_LEVELS.Days);
    expect(computeTimelineWidth(tenDaySpan, ZOOM_LEVELS.Quarters, 0)).toBe(10 * ZOOM_LEVELS.Quarters);
  });

  test("Days zoom produces a much wider column than Quarters zoom for the same schedule", () => {
    const daysWidth = computeTimelineWidth(tenDaySpan, ZOOM_LEVELS.Days, 0);
    const quartersWidth = computeTimelineWidth(tenDaySpan, ZOOM_LEVELS.Quarters, 0);
    expect(daysWidth).toBeGreaterThan(quartersWidth);
  });

  test("never returns less than minWidth, even for a very short or zero-length schedule", () => {
    const zeroSpan = { minMs: 0, maxMs: 0 };
    expect(computeTimelineWidth(zeroSpan, ZOOM_LEVELS.Days, 200)).toBe(200);
  });

  test("all four named zoom levels exist and are in descending pixel density", () => {
    expect(Object.keys(ZOOM_LEVELS)).toEqual(["Days", "Weeks", "Months", "Quarters"]);
    expect(ZOOM_LEVELS.Days).toBeGreaterThan(ZOOM_LEVELS.Weeks);
    expect(ZOOM_LEVELS.Weeks).toBeGreaterThan(ZOOM_LEVELS.Months);
    expect(ZOOM_LEVELS.Months).toBeGreaterThan(ZOOM_LEVELS.Quarters);
  });
});
