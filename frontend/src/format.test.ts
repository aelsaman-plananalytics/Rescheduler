import { describe, expect, it } from "vitest";

import { addDays, floatTone, formatDays, formatSlip, toInputDate, formatFloat, wholeDays } from "./format";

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

describe("addDays", () => {
  it("moves a day forwards and back", () => {
    expect(addDays("2027-11-15", 7)).toBe("2027-11-22");
    expect(addDays("2027-11-22", -7)).toBe("2027-11-15");
  });

  it("rolls over a month and a year", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2027-12-31", 1)).toBe("2028-01-01");
  });

  it("knows February's length, leap year or not", () => {
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("survives a clock change, which arithmetic on milliseconds does not", () => {
    // Britain springs forward on 28 March 2027; that day is 23 hours long.
    expect(addDays("2027-03-27", 1)).toBe("2027-03-28");
    expect(addDays("2027-03-28", 1)).toBe("2027-03-29");
    expect(addDays("2027-10-30", 1)).toBe("2027-10-31");
  });

  it("stands still for nothing", () => {
    expect(addDays("2027-06-01", 0)).toBe("2027-06-01");
  });
});

describe("float in whole days, as P6 shows it", () => {
  it("rounds an hour over a whole day away", () => {
    expect(formatFloat(449, 8)).toBe("56d");
    expect(formatFloat(129, 8)).toBe("16d");
  });

  it("keeps negative float negative", () => {
    expect(formatFloat(-144, 8)).toBe("-18d");
  });

  it("never prints minus zero", () => {
    expect(formatFloat(-1, 8)).toBe("0d");
    expect(wholeDays(-0.2)).toBe(0);
  });
});
