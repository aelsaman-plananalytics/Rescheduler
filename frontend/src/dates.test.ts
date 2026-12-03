import { describe, expect, it } from "vitest";
import { formatDate, formatDateRange } from "./dates";

describe("formatDate", () => {
  it("writes an ISO date in UK order", () => {
    expect(formatDate("2026-07-15")).toBe("15-07-2026");
  });

  it("keeps leading zeros, so widths stay aligned down a column", () => {
    expect(formatDate("2026-01-05")).toBe("05-01-2026");
  });

  it("ignores a time part", () => {
    // Nothing sends one today, but the parser's own output format carries
    // times and a future field might.
    expect(formatDate("2026-07-15T09:30:00Z")).toBe("15-07-2026");
    expect(formatDate("2026-07-15 09:30")).toBe("15-07-2026");
  });

  it("renders nothing for an absent date rather than a placeholder", () => {
    // A blank cell and "unknown" are different claims; the table draws blank.
    expect(formatDate(null)).toBe("");
    expect(formatDate(undefined)).toBe("");
    expect(formatDate("")).toBe("");
  });

  it("passes through anything that is not an ISO date", () => {
    // Showing it is how somebody notices the upstream bug; blanking it hides
    // the bug and the value.
    expect(formatDate("not a date")).toBe("not a date");
    expect(formatDate("15/07/2026")).toBe("15/07/2026");
  });

  it("does not reorder a date that is already in UK order", () => {
    // Guards against double-formatting if a caller is ever applied twice:
    // "15-07-2026" is not ISO, so it comes back untouched rather than
    // becoming "2026-07-15" or worse.
    expect(formatDate("15-07-2026")).toBe("15-07-2026");
  });

  it("handles the ambiguous case the format exists for", () => {
    // 7 August, not 8 July. The whole point.
    expect(formatDate("2026-08-07")).toBe("07-08-2026");
  });
});

describe("formatDateRange", () => {
  it("joins two dates", () => {
    expect(formatDateRange("2026-07-15", "2026-09-30")).toBe("15-07-2026 - 30-09-2026");
  });

  it("marks a missing end as unknown rather than dropping the separator", () => {
    expect(formatDateRange("2026-07-15", null)).toBe("15-07-2026 - ?");
    expect(formatDateRange(null, "2026-09-30")).toBe("? - 30-09-2026");
  });
});
