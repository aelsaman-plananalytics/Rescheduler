import { describe, expect, it } from "vitest";

import { nextKeys, sortActivities } from "./sorting";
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

describe("ordering", () => {
  const rows = [
    activity({ task_id: "2", task_code: "B", total_float: 40 }),
    activity({ task_id: "1", task_code: "A", total_float: 120 }),
    activity({ task_id: "3", task_code: "C", total_float: 0 }),
  ];

  it("sorts ascending and descending", () => {
    expect(codes(sortActivities(rows, [{ field: "float", direction: "asc" }]))).toEqual(
      ["C", "B", "A"],
    );
    expect(codes(sortActivities(rows, [{ field: "float", direction: "desc" }]))).toEqual(
      ["A", "B", "C"],
    );
  });

  it("compares dates as dates, not as the text shown", () => {
    const byDate = [
      activity({ task_code: "late", early_start: "2027-10-01T08:00:00" }),
      activity({ task_code: "early", early_start: "2027-02-01T08:00:00" }),
    ];
    expect(codes(sortActivities(byDate, [{ field: "start", direction: "asc" }]))).toEqual(
      ["early", "late"],
    );
  });

  it("does not disturb the list it was given", () => {
    const original = [...rows];
    sortActivities(rows, [{ field: "float", direction: "asc" }]);
    expect(rows).toEqual(original);
  });

  it("breaks ties on the code, so repeat sorts do not shuffle rows", () => {
    const tied = [
      activity({ task_code: "C-3", total_float: 8 }),
      activity({ task_code: "A-1", total_float: 8 }),
      activity({ task_code: "B-2", total_float: 8 }),
    ];
    expect(codes(sortActivities(tied, [{ field: "float", direction: "desc" }]))).toEqual(
      ["A-1", "B-2", "C-3"],
    );
  });
});

describe("values that are not there", () => {
  const rows = [
    activity({ task_code: "unknown", total_float: null }),
    activity({ task_code: "tight", total_float: 0 }),
    activity({ task_code: "slack", total_float: 200 }),
  ];

  it("sorts an unknown float last, not as zero", () => {
    // Zero would file it among the most critical work in the programme.
    expect(codes(sortActivities(rows, [{ field: "float", direction: "asc" }]))).toEqual(
      ["tight", "slack", "unknown"],
    );
  });

  it("keeps it last when the direction is flipped", () => {
    expect(codes(sortActivities(rows, [{ field: "float", direction: "desc" }]))).toEqual(
      ["slack", "tight", "unknown"],
    );
  });

  it("treats a missing date the same way", () => {
    const undated = [
      activity({ task_code: "undated", early_start: null }),
      activity({ task_code: "dated", early_start: "2027-03-01T08:00:00" }),
    ];
    for (const direction of ["asc", "desc"] as const) {
      expect(codes(sortActivities(undated, [{ field: "start", direction }]))).toEqual([
        "dated",
        "undated",
      ]);
    }
  });
});

describe("clicking a header", () => {
  it("goes ascending, then descending, then back to no sort", () => {
    const first = nextKeys([], "start");
    expect(first).toEqual([{ field: "start", direction: "asc" }]);

    const second = nextKeys(first, "start");
    expect(second).toEqual([{ field: "start", direction: "desc" }]);

    expect(nextKeys(second, "start")).toEqual([]);
  });

  it("starts afresh on a different column", () => {
    expect(nextKeys([{ field: "start", direction: "desc" }], "float")).toEqual([
      { field: "float", direction: "asc" },
    ]);
  });
});
