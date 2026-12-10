import { describe, expect, test } from "vitest";
import { applyFilters } from "./filters";
import type { Activity } from "../grouping/types";

function activity(a: Partial<Activity> & { activityId: string }): Activity {
  return { finish: null, totalFloat: null, percentComplete: null, ...a };
}

describe("applyFilters", () => {
  test("no criteria set passes everything through unchanged", () => {
    const activities = [activity({ activityId: "A1" }), activity({ activityId: "A2" })];
    expect(applyFilters(activities, {})).toEqual(activities);
  });

  describe("incompleteOnly", () => {
    const activities = [
      activity({ activityId: "DONE", percentComplete: 100 }),
      activity({ activityId: "PARTIAL", percentComplete: 45 }),
      activity({ activityId: "NOT_STARTED", percentComplete: null }), // no data yet counts as incomplete, not excluded
    ];

    test("keeps only activities below 100% complete, including unstarted (null) ones", () => {
      const result = applyFilters(activities, { incompleteOnly: true });
      expect(result.map((a) => a.activityId)).toEqual(["PARTIAL", "NOT_STARTED"]);
    });
  });

  describe("finishingWithinWeeksOf", () => {
    const reference = "2026-01-01";
    const activities = [
      activity({ activityId: "ALREADY_FINISHED", finish: "2025-12-01" }), // before reference - excluded
      activity({ activityId: "WITHIN_WINDOW", finish: "2026-02-01" }), // ~4.5 weeks after reference
      activity({ activityId: "FAR_FUTURE", finish: "2026-06-01" }), // well past a 12-week window
      activity({ activityId: "NO_FINISH_DATE", finish: null }),
    ];

    test("keeps only activities finishing between the reference date and reference + N weeks", () => {
      const result = applyFilters(activities, { finishingWithinWeeksOf: { referenceDate: reference, weeks: 12 } });
      expect(result.map((a) => a.activityId)).toEqual(["WITHIN_WINDOW"]);
    });

    test("an activity with no finish date is excluded, not treated as a match", () => {
      const result = applyFilters([activities[3]], { finishingWithinWeeksOf: { referenceDate: reference, weeks: 12 } });
      expect(result).toEqual([]);
    });
  });

  describe("totalFloatUnderDays", () => {
    const activities = [
      activity({ activityId: "CRITICAL", totalFloat: 0 }),
      activity({ activityId: "LOW_FLOAT", totalFloat: 15 }),
      activity({ activityId: "HIGH_FLOAT", totalFloat: 40 }),
      activity({ activityId: "NO_FLOAT_DATA", totalFloat: null }),
    ];

    test("keeps only activities with totalFloat strictly under the threshold", () => {
      const result = applyFilters(activities, { totalFloatUnderDays: 20 });
      expect(result.map((a) => a.activityId)).toEqual(["CRITICAL", "LOW_FLOAT"]);
    });

    test("an activity with no float data is excluded, not treated as passing", () => {
      const result = applyFilters([activities[3]], { totalFloatUnderDays: 20 });
      expect(result).toEqual([]);
    });
  });

  describe("search", () => {
    const activities = [
      activity({ activityId: "A1000", activityName: "Drainage Detailed Design" }),
      activity({ activityId: "A2000", activityName: "Foundation Design" }),
      activity({ activityId: "DRN-99", activityName: "Unrelated" }),
    ];

    test("matches on activity name, case-insensitively", () => {
      expect(applyFilters(activities, { search: "drainage" }).map((a) => a.activityId)).toEqual(["A1000"]);
    });

    test("matches on activity id too, not just name", () => {
      expect(applyFilters(activities, { search: "DRN" }).map((a) => a.activityId)).toEqual(["DRN-99"]);
    });

    test("a whitespace-only search imposes no constraint", () => {
      expect(applyFilters(activities, { search: "   " })).toHaveLength(3);
    });

    test("an activity with no name is not a crash, just a non-match on name", () => {
      const noName = [activity({ activityId: "X1", activityName: null })];
      expect(applyFilters(noName, { search: "anything" })).toEqual([]);
      expect(applyFilters(noName, { search: "X1" })).toHaveLength(1);
    });
  });

  describe("status filters", () => {
    const activities = [
      activity({ activityId: "NS", status: "Not Started" }),
      activity({ activityId: "IP", status: "In Progress" }),
      activity({ activityId: "DONE", status: "Complete" }),
    ];

    test("inProgressOnly isolates started-but-unfinished work", () => {
      expect(applyFilters(activities, { inProgressOnly: true }).map((a) => a.activityId)).toEqual(["IP"]);
    });

    test("notStartedOnly excludes in-progress work, unlike incompleteOnly", () => {
      // The distinction that matters: incompleteOnly keeps both NS and IP.
      expect(applyFilters(activities, { notStartedOnly: true }).map((a) => a.activityId)).toEqual(["NS"]);
      expect(applyFilters(activities, { incompleteOnly: true }).map((a) => a.activityId)).toEqual(["NS", "IP"]);
    });

    test("completeOnly is the complement of incompleteOnly", () => {
      expect(applyFilters(activities, { completeOnly: true }).map((a) => a.activityId)).toEqual(["DONE"]);
    });
  });

  describe("critical filters", () => {
    const activities = [
      activity({ activityId: "ZERO", totalFloat: 0 }),
      activity({ activityId: "NEGATIVE", totalFloat: -4 }),
      activity({ activityId: "SLACK", totalFloat: 12 }),
    ];

    test("criticalOnly includes negative float, not just exactly zero", () => {
      expect(applyFilters(activities, { criticalOnly: true }).map((a) => a.activityId)).toEqual(["ZERO", "NEGATIVE"]);
    });

    test("nonCriticalOnly is the deliberate opposite", () => {
      expect(applyFilters(activities, { nonCriticalOnly: true }).map((a) => a.activityId)).toEqual(["SLACK"]);
    });
  });

  describe("milestonesOnly", () => {
    test("detects a milestone by zero duration or by type label", () => {
      const activities = [
        activity({ activityId: "ZERO_DURATION", start: "2026-05-01", finish: "2026-05-01" }),
        activity({ activityId: "LABELLED", start: "2026-05-01", finish: "2026-05-10", activityType: "Finish Milestone" }),
        activity({ activityId: "ORDINARY", start: "2026-05-01", finish: "2026-05-10" }),
      ];
      expect(applyFilters(activities, { milestonesOnly: true }).map((a) => a.activityId)).toEqual([
        "ZERO_DURATION",
        "LABELLED",
      ]);
    });

    test("goes by P6's activity type when there is one, as P6's own filter does", () => {
      const activities = [
        activity({ activityId: "START_MILE", start: "2026-05-01T08:00:00", finish: "2026-05-01T08:00:00", activityType: "TT_Mile" }),
        activity({ activityId: "FINISH_MILE", start: "2026-05-01T16:00:00", finish: "2026-05-01T16:00:00", activityType: "TT_FinMile" }),
        // A task with nothing left to do is still a task.
        activity({ activityId: "DONE_TASK", start: "2026-05-01T08:00:00", finish: "2026-05-01T08:00:00", activityType: "TT_Task" }),
      ];
      expect(applyFilters(activities, { milestonesOnly: true }).map((a) => a.activityId)).toEqual([
        "START_MILE",
        "FINISH_MILE",
      ]);
    });
  });

  describe("overdueOf", () => {
    const reference = "2026-06-01";

    test("late and unfinished is overdue; late but complete is simply done", () => {
      const activities = [
        activity({ activityId: "LATE_OPEN", finish: "2026-05-01", status: "In Progress" }),
        activity({ activityId: "LATE_DONE", finish: "2026-05-01", status: "Complete" }),
        activity({ activityId: "FUTURE", finish: "2026-07-01", status: "Not Started" }),
      ];
      expect(applyFilters(activities, { overdueOf: reference }).map((a) => a.activityId)).toEqual(["LATE_OPEN"]);
    });
  });

  describe("date ranges", () => {
    const activities = [
      activity({ activityId: "JAN", start: "2026-01-15", finish: "2026-01-20" }),
      activity({ activityId: "JUN", start: "2026-06-15", finish: "2026-06-20" }),
      activity({ activityId: "NO_DATES", start: null, finish: null }),
    ];

    test("startsBetween honours both bounds inclusively", () => {
      expect(applyFilters(activities, { startsBetween: { from: "2026-01-01", to: "2026-01-31" } }).map((a) => a.activityId)).toEqual(["JAN"]);
    });

    test("an open-ended range needs only one bound", () => {
      expect(applyFilters(activities, { startsBetween: { from: "2026-03-01" } }).map((a) => a.activityId)).toEqual(["JUN"]);
    });

    test("an activity with no date fails a bounded range rather than passing it", () => {
      expect(applyFilters(activities, { finishesBetween: { from: "2026-01-01" } }).map((a) => a.activityId)).toEqual(["JAN", "JUN"]);
    });

    test("an empty range object imposes no constraint", () => {
      expect(applyFilters(activities, { startsBetween: {} })).toHaveLength(3);
    });
  });

  describe("wbsIds", () => {
    const activities = [
      activity({ activityId: "IN_W4", wbsId: "W4" }),
      activity({ activityId: "IN_W5", wbsId: "W5" }),
      activity({ activityId: "NO_WBS", wbsId: null }),
    ];

    test("keeps activities whose wbsId is in the allowed list", () => {
      expect(applyFilters(activities, { wbsIds: ["W4"] }).map((a) => a.activityId)).toEqual(["IN_W4"]);
    });

    test("an empty list imposes no constraint, rather than excluding everything", () => {
      expect(applyFilters(activities, { wbsIds: [] })).toHaveLength(3);
    });
  });

  describe("codes", () => {
    const activities = [
      activity({ activityId: "CIVIL_A1", codes: { Discipline: "Civil", Area: "Area 01" } }),
      activity({ activityId: "CIVIL_A2", codes: { Discipline: "Civil", Area: "Area 02" } }),
      activity({ activityId: "MEP_A1", codes: { Discipline: "MEP", Area: "Area 01" } }),
      activity({ activityId: "UNCODED", codes: {} }),
    ];

    test("values within one code type OR together", () => {
      expect(applyFilters(activities, { codes: { Discipline: ["Civil", "MEP"] } }).map((a) => a.activityId)).toEqual([
        "CIVIL_A1",
        "CIVIL_A2",
        "MEP_A1",
      ]);
    });

    test("separate code types AND together", () => {
      expect(applyFilters(activities, { codes: { Discipline: ["Civil"], Area: ["Area 01"] } }).map((a) => a.activityId)).toEqual(["CIVIL_A1"]);
    });

    test("an activity missing the filtered code type is excluded", () => {
      expect(applyFilters(activities, { codes: { Discipline: ["Civil"] } }).map((a) => a.activityId)).not.toContain("UNCODED");
    });

    test("an empty value list for a type imposes no constraint for that type", () => {
      expect(applyFilters(activities, { codes: { Discipline: [] } })).toHaveLength(4);
    });
  });

  test("multiple criteria combine with AND, not OR", () => {
    const activities = [
      // matches all three criteria
      activity({ activityId: "MATCHES_ALL", percentComplete: 50, finish: "2026-01-15", totalFloat: 5 }),
      // incomplete and low float, but finishes too far out
      activity({ activityId: "FINISHES_LATE", percentComplete: 50, finish: "2026-12-01", totalFloat: 5 }),
      // finishes in window and low float, but already 100% complete
      activity({ activityId: "ALREADY_DONE", percentComplete: 100, finish: "2026-01-15", totalFloat: 5 }),
    ];

    const result = applyFilters(activities, {
      incompleteOnly: true,
      finishingWithinWeeksOf: { referenceDate: "2026-01-01", weeks: 12 },
      totalFloatUnderDays: 20,
    });
    expect(result.map((a) => a.activityId)).toEqual(["MATCHES_ALL"]);
  });

  describe("activityIds (hand-picked)", () => {
    // The case that asked for it: key milestones plus anything called
    // "Summary", which no AND of the other filters can express.
    const activities = [
      activity({ activityId: "MS1", activityName: "Key Milestone - Stage 2 complete" }),
      activity({ activityId: "A1", activityName: "Pour slab" }),
      activity({ activityId: "S1", activityName: "Design Summary" }),
      activity({ activityId: "A2", activityName: "Formwork" }),
    ];

    test("shows only the picked activities, in schedule order", () => {
      expect(applyFilters(activities, { activityIds: ["S1", "MS1"] }).map((a) => a.activityId)).toEqual(["MS1", "S1"]);
    });

    test("an empty pick is no constraint", () => {
      expect(applyFilters(activities, { activityIds: [] })).toHaveLength(4);
    });

    test("picked ids that are not in this schedule are ignored, not an error", () => {
      expect(applyFilters(activities, { activityIds: ["MS1", "GONE"] }).map((a) => a.activityId)).toEqual(["MS1"]);
    });

    test("ANDs with the other filters", () => {
      expect(applyFilters(activities, { activityIds: ["MS1", "S1"], search: "summary" }).map((a) => a.activityId)).toEqual(["S1"]);
    });
  });
});

describe("date ranges against timestamped dates", () => {
  test("an activity on the last day of the range is inside it", () => {
    const activities = [
      activity({ activityId: "LAST_DAY", start: "2026-01-31T08:00:00", finish: "2026-01-31T16:00:00" }),
      activity({ activityId: "NEXT_DAY", start: "2026-02-01T08:00:00", finish: "2026-02-01T16:00:00" }),
    ];
    expect(
      applyFilters(activities, { finishesBetween: { from: "2026-01-01", to: "2026-01-31" } }).map((a) => a.activityId),
    ).toEqual(["LAST_DAY"]);
  });
});
