import { describe, expect, test } from "vitest";
import { describeFilters } from "./viewSummary";

describe("describeFilters", () => {
  test("a view with no filters summarises to nothing, so the caller can omit the clause", () => {
    expect(describeFilters({})).toBe("");
    expect(describeFilters(null)).toBe("");
    expect(describeFilters(undefined)).toBe("");
  });

  test("empty strings and false flags are not filters", () => {
    // The filter UI stores "not applied" as "" and false rather than as an
    // absent key, so treating falsy values as active would make every view
    // claim to filter.
    expect(
      describeFilters({
        search: "",
        status: "",
        criticality: "",
        milestonesOnly: false,
        weeks: "",
        floatUnder: "",
        overdue: false,
        startFrom: "",
        startTo: "",
        finishFrom: "",
        finishTo: "",
        wbsIds: [],
        codes: {},
      }),
    ).toBe("");
  });

  test("whitespace-only search is not a filter", () => {
    expect(describeFilters({ search: "   " })).toBe("");
  });

  test("names each criterion in the order a planner would say it", () => {
    expect(
      describeFilters({ search: "drainage", status: "incomplete", weeks: "6" }),
    ).toBe('"drainage", incomplete, next 6 weeks');
  });

  test("status and criticality use readable labels, not the stored codes", () => {
    expect(describeFilters({ status: "notStarted" })).toBe("not started");
    expect(describeFilters({ criticality: "nonCritical" })).toBe("non-critical only");
  });

  test("an unrecognised status code is skipped rather than printed raw", () => {
    expect(describeFilters({ status: "somethingNew" })).toBe("");
  });

  test("boolean quick filters read as their own names", () => {
    expect(describeFilters({ milestonesOnly: true, overdue: true })).toBe("milestones only, overdue");
  });

  test("date ranges are signalled, not printed in full", () => {
    // Two ISO dates per range would take more room than everything else on
    // the line combined; the point is that a bound exists.
    expect(describeFilters({ startFrom: "2026-01-01" })).toBe("start range");
    expect(describeFilters({ finishFrom: "2026-01-01", finishTo: "2026-06-30" })).toBe("finish range");
  });

  test("WBS branches are counted, since their ids mean nothing to a reader", () => {
    expect(describeFilters({ wbsIds: ["WBS1"] })).toBe("1 WBS branch");
    expect(describeFilters({ wbsIds: ["WBS1", "WBS2", "WBS3"] })).toBe("3 WBS branches");
  });

  test("a single code value is named, several are counted", () => {
    expect(describeFilters({ codes: { Discipline: ["Civil"] } })).toBe("Discipline: Civil");
    expect(describeFilters({ codes: { Discipline: ["Civil", "MEP", "Structural"] } })).toBe(
      "Discipline (3)",
    );
  });

  test("a code type with no values selected imposes nothing and is skipped", () => {
    expect(describeFilters({ codes: { Discipline: [] } })).toBe("");
  });

  test("several code types are all listed", () => {
    expect(
      describeFilters({ codes: { Discipline: ["Civil"], Area: ["Area 01", "Area 02"] } }),
    ).toBe("Discipline: Civil, Area (2)");
  });

  test("a malformed config does not throw", () => {
    // Views come from the server as opaque JSON; one written by an older or
    // newer build must not take the Views panel down.
    expect(() => describeFilters({ codes: "not an object", wbsIds: "nope", weeks: 6 })).not.toThrow();
    expect(describeFilters({ codes: "not an object", wbsIds: "nope" })).toBe("");
  });

  test("the full seeded Civil view reads as a sentence", () => {
    expect(
      describeFilters({
        search: "",
        status: "incomplete",
        criticality: "",
        milestonesOnly: false,
        weeks: "6",
        floatUnder: "",
        overdue: false,
        startFrom: "",
        startTo: "",
        finishFrom: "",
        finishTo: "",
        wbsIds: [],
        codes: { Discipline: ["Drainage", "Earthworks", "Roads", "Utilities"] },
      }),
    ).toBe("incomplete, next 6 weeks, Discipline (4)");
  });

  test("a hand-picked set says how many activities it holds", () => {
    expect(describeFilters({ activityIds: ["A", "B", "C"] })).toBe("3 picked activities");
    expect(describeFilters({ activityIds: ["A"] })).toBe("1 picked activity");
    expect(describeFilters({ activityIds: [] })).toBe("");
  });
});
