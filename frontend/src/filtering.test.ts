import { describe, expect, it } from "vitest";

import { activeCount, applyFilters, CLEARED, NO_FILTERS } from "./filtering";
import type { Activity } from "./types";

function activity(over: Partial<Activity> = {}): Activity {
  return {
    task_id: "1",
    task_code: "A-100",
    task_name: "An activity",
    task_type: "TT_Task",
    status: "TK_NotStart",
    wbs_id: "w1",
    remaining_hours: 40,
    hours_per_day: 8,
    early_start: "2027-01-04T08:00:00",
    early_finish: "2027-01-08T16:00:00",
    total_float: 80,
    is_critical: false,
    constraint: null,
    constraint_date: null,
    ...over,
  };
}

const codes = (rows: Activity[]) => rows.map((a) => a.task_code);

const programme = [
  activity({ task_code: "done", status: "TK_Complete", total_float: null }),
  activity({ task_code: "running", status: "TK_Active" }),
  activity({ task_code: "waiting", status: "TK_NotStart" }),
  activity({ task_code: "tight", is_critical: true, total_float: 0 }),
  activity({ task_code: "late", is_critical: true, total_float: -40 }),
  activity({ task_code: "marker", task_type: "TT_FinMile", wbs_id: "w2" }),
];

describe("status", () => {
  it("hides finished work by default", () => {
    expect(codes(applyFilters(programme, NO_FILTERS))).not.toContain("done");
  });

  it("shows everything once cleared", () => {
    expect(applyFilters(programme, CLEARED)).toHaveLength(programme.length);
  });

  it("picks out each state on its own", () => {
    const only = (status: typeof NO_FILTERS.status) =>
      codes(applyFilters(programme, { ...CLEARED, status }));
    expect(only("complete")).toEqual(["done"]);
    expect(only("inProgress")).toEqual(["running"]);
    expect(only("notStarted")).toContain("waiting");
    expect(only("notStarted")).not.toContain("running");
  });
});

describe("criticality", () => {
  it("separates critical from the rest", () => {
    expect(codes(applyFilters(programme, { ...CLEARED, criticality: "critical" })))
      .toEqual(["tight", "late"]);
    expect(codes(applyFilters(programme, { ...CLEARED, criticality: "nonCritical" })))
      .not.toContain("tight");
  });

  it("gives negative float its own answer, not a shade of critical", () => {
    // On a programme where critical means float at or below zero, negative
    // work would otherwise be buried among everything sitting exactly on it.
    expect(codes(applyFilters(programme, { ...CLEARED, criticality: "negative" })))
      .toEqual(["late"]);
  });

  it("does not call unknown float negative", () => {
    const unknown = [activity({ task_code: "done", total_float: null })];
    expect(applyFilters(unknown, { ...CLEARED, criticality: "negative" })).toEqual([]);
  });
});

describe("the rest", () => {
  it("narrows to milestones", () => {
    expect(codes(applyFilters(programme, { ...CLEARED, milestonesOnly: true })))
      .toEqual(["marker"]);
  });

  it("narrows to chosen WBS branches", () => {
    expect(codes(applyFilters(programme, { ...CLEARED, wbsIds: ["w2"] })))
      .toEqual(["marker"]);
  });

  it("searches the code and the name, ignoring case", () => {
    expect(codes(applyFilters(programme, { ...CLEARED, query: "MARK" })))
      .toEqual(["marker"]);
    expect(codes(applyFilters(programme, { ...CLEARED, query: "an activity" })))
      .toHaveLength(programme.length);
  });

  it("applies every rule at once", () => {
    const narrow = applyFilters(programme, {
      ...CLEARED,
      status: "incomplete",
      criticality: "critical",
      query: "late",
    });
    expect(codes(narrow)).toEqual(["late"]);
  });
});

describe("how many are on", () => {
  it("counts nothing when nothing is set", () => {
    expect(activeCount(CLEARED)).toBe(0);
  });

  it("counts the default that hides finished work", () => {
    expect(activeCount(NO_FILTERS)).toBe(1);
  });

  it("counts whitespace in the search box as nothing", () => {
    expect(activeCount({ ...CLEARED, query: "   " })).toBe(0);
  });

  it("counts a list of branches once, however many are picked", () => {
    expect(activeCount({ ...CLEARED, wbsIds: ["a", "b", "c"] })).toBe(1);
  });
});
