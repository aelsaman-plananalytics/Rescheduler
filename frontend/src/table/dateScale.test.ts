import { describe, expect, test } from "vitest";
import { computeDateDomain, dateToX } from "./dateScale";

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
