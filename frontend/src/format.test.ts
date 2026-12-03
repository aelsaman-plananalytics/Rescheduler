import { describe, expect, it } from "vitest";

import { floatTone, formatDays, formatSlip, toInputDate } from "./format";

/**
 * These convert P6's working hours into what a planner reads. They are the
 * only arithmetic on the frontend, and getting them wrong misreports a
 * schedule that is itself correct - so they are worth pinning down.
 */

describe("formatDays", () => {
  it("converts working hours to days on the project calendar", () => {
    expect(formatDays(40, 8)).toBe("5d");
    expect(formatDays(4, 8)).toBe("0.5d");
  });

  it("uses the calendar's own day length, not a hardcoded eight", () => {
    expect(formatDays(40, 10)).toBe("4d");
  });

  it("keeps negative float negative rather than clamping it", () => {
    expect(formatDays(-24, 8)).toBe("-3d");
  });

  it("renders nothing for an activity with no float", () => {
    expect(formatDays(null, 8)).toBe("-");
  });
});

describe("formatSlip", () => {
  it("says which way the completion date moved", () => {
    expect(formatSlip(40, 8)).toBe("5 days later");
    expect(formatSlip(-16, 8)).toBe("2 days earlier");
  });

  it("does not pluralise a single day", () => {
    expect(formatSlip(8, 8)).toBe("1 day later");
  });

  it("calls no movement what it is", () => {
    expect(formatSlip(0, 8)).toBe("No change");
  });
});

describe("floatTone", () => {
  it("marks negative float apart from merely critical", () => {
    expect(floatTone(-8)).toBe("negative");
    expect(floatTone(0)).toBe("critical");
    expect(floatTone(80)).toBe("");
  });
});

describe("toInputDate", () => {
  it("takes the calendar day out of a P6 timestamp", () => {
    expect(toInputDate("2027-11-15T08:00:00")).toBe("2027-11-15");
  });

  it("survives an activity with no date", () => {
    expect(toInputDate(null)).toBe("");
  });
});
