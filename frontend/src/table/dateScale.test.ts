import { describe, expect, test } from "vitest";
import { computeDateDomain, dateToX, instantMs, pixelsToDays } from "./dateScale";

describe("computeDateDomain", () => {
  test("finds min/max across dates regardless of input order", () => {
    const domain = computeDateDomain(["2026-06-15", "2026-01-01", "2026-12-31", "2026-03-01"]);
    expect(domain).toEqual({ minMs: new Date("2026-01-01").getTime(), maxMs: new Date("2026-12-31").getTime() });
  });

  test("ignores null/undefined entries", () => {
    const domain = computeDateDomain([null, "2026-01-01", undefined, "2026-06-01"]);
    expect(domain).toEqual({ minMs: new Date("2026-01-01").getTime(), maxMs: new Date("2026-06-01").getTime() });
  });

  test("returns null when no valid dates are given", () => {
    expect(computeDateDomain([])).toBeNull();
    expect(computeDateDomain([null, undefined])).toBeNull();
  });
});

describe("dateToX", () => {
  const domain = { minMs: new Date("2026-01-01").getTime(), maxMs: new Date("2026-01-11").getTime() }; // 10-day span

  test("domain min maps to x=0, domain max maps to pixelWidth", () => {
    expect(dateToX("2026-01-01", domain, 1000)).toBe(0);
    expect(dateToX("2026-01-11", domain, 1000)).toBe(1000);
  });

  test("a date halfway through the domain maps to half the pixel width", () => {
    expect(dateToX("2026-01-06", domain, 1000)).toBe(500);
  });

  test("null/undefined date maps to null, not 0 or a crash", () => {
    expect(dateToX(null, domain, 1000)).toBeNull();
    expect(dateToX(undefined, domain, 1000)).toBeNull();
  });

  test("a date outside the domain clamps to the nearest edge rather than going negative or past pixelWidth", () => {
    expect(dateToX("2025-01-01", domain, 1000)).toBe(0);
    expect(dateToX("2027-01-01", domain, 1000)).toBe(1000);
  });

  test("a zero-span domain (single-day schedule) does not divide by zero", () => {
    const singleDay = { minMs: new Date("2026-01-01").getTime(), maxMs: new Date("2026-01-01").getTime() };
    expect(dateToX("2026-01-01", singleDay, 1000)).toBe(0);
  });
});

describe("pixelsToDays", () => {
  // A hundred days across a thousand pixels: ten pixels to the day.
  const domain = {
    minMs: new Date("2027-01-01").getTime(),
    maxMs: new Date("2027-04-11").getTime(),
  };

  test("is the inverse of dateToX over the same domain", () => {
    const start = dateToX("2027-02-01", domain, 1000)!;
    const later = dateToX("2027-02-08", domain, 1000)!;
    expect(pixelsToDays(later - start, domain, 1000)).toBe(7);
  });

  test("reads a pull backwards as negative", () => {
    expect(pixelsToDays(-70, domain, 1000)).toBe(-7);
  });

  test("rounds to whole days, because a schedule moves in days", () => {
    expect(pixelsToDays(14, domain, 1000)).toBe(1);
    expect(pixelsToDays(4, domain, 1000)).toBe(0);
  });

  test("does not divide by a zero-width pane", () => {
    expect(pixelsToDays(50, domain, 0)).toBeTypeOf("number");
    expect(Number.isFinite(pixelsToDays(50, domain, 0))).toBe(true);
  });
});

describe("one clock for bars and ruler", () => {
  test("a summer date-time sits on the same day line as the bare date", () => {
    // Read as local time, midnight on 1 June in British Summer Time is an
    // hour before the ruler's 1 June - the offset every bar used to carry.
    expect(instantMs("2027-06-01T00:00:00")).toBe(instantMs("2027-06-01"));
    expect(instantMs("2027-06-01T08:00:00") - instantMs("2027-06-01")).toBe(8 * 3_600_000);
  });

  test("a date that says its zone keeps it", () => {
    expect(instantMs("2027-06-01T08:00:00Z")).toBe(Date.UTC(2027, 5, 1, 8));
    expect(instantMs("2027-06-01T09:00:00+01:00")).toBe(Date.UTC(2027, 5, 1, 8));
  });

  test("puts a bar's start exactly on its day's tick", () => {
    const domain = computeDateDomain(["2027-05-01", "2027-07-01"])!;
    expect(dateToX("2027-06-01T00:00:00", domain, 1000)).toBe(dateToX("2027-06-01", domain, 1000));
  });
});
