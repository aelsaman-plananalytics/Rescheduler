import { describe, expect, it } from "vitest";

import { toActivities, toWbsNodes } from "./adapt";
import type { Activity, Change, Diff, Programme, WbsNode } from "./types";

/**
 * The one seam between the scheduler's model and the viewer's. Everything
 * the grid shows passes through here, so a rename or a unit slipping is a
 * whole-screen error rather than a local one.
 */

function row(over: Partial<Activity> = {}): Activity {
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

function programme(over: Partial<Programme> = {}): Programme {
  return {
    id: "p",
    name: "programme-a.xer",
    data_date: "2026-12-01T00:00:00",
    completion: "2027-11-19T16:00:00",
    hours_per_day: 8,
    activity_count: 1,
    relationship_count: 0,
    critical_count: 0,
    critical_by: "total float",
    limitations: [],
    activities: [],
    wbs: [],
    links: [],
    ...over,
  };
}

function diffWith(changes: Change[]): Diff {
  return {
    completion_before: null,
    completion_after: null,
    slip_hours: 0,
    slip_days: 0,
    replaced_constraints: [],
    moved_count: changes.filter((c) => c.moved).length,
    unchanged_count: 0,
    changes,
    newly_critical: [],
    newly_negative: [],
  };
}

function change(over: Partial<Change> = {}): Change {
  return {
    task_id: "1",
    task_code: "A-100",
    task_name: "An activity",
    early_start_before: "2027-01-04T08:00:00",
    early_start_after: "2027-01-11T08:00:00",
    early_finish_before: "2027-01-08T16:00:00",
    early_finish_after: "2027-01-15T16:00:00",
    total_float_before: 80,
    total_float_after: 40,
    float_lost: 40,
    critical_before: false,
    critical_after: false,
    moved: true,
    became_critical: false,
    went_negative: false,
    ...over,
  };
}

describe("hours become days, on the activity's own calendar", () => {
  it("gives the original duration in days", () => {
    const [a] = toActivities(programme(), [row({ original_hours: 80 })], null);
    expect(a.originalDuration).toBe(10);
  });
  
  it("passes % complete through as P6 states it", () => {
    const [a] = toActivities(programme(), [row({ percent_complete: 37.5 })], null);
    expect(a.percentComplete).toBe(37.5);
  });

  it("converts float and remaining duration", () => {
    const [a] = toActivities(programme(), [row()], null);
    expect(a.totalFloat).toBe(10);
    expect(a.remainingDuration).toBe(5);
  });

  it("uses a twelve-hour calendar where the activity has one", () => {
    const [a] = toActivities(
      programme(),
      [row({ hours_per_day: 12, total_float: 60, remaining_hours: 24 })],
      null,
    );
    expect(a.totalFloat).toBe(5);
    expect(a.remainingDuration).toBe(2);
  });

  it("leaves a value that is not there alone, rather than making it zero", () => {
    const [a] = toActivities(
      programme(),
      [row({ total_float: null, remaining_hours: null })],
      null,
    );
    expect(a.totalFloat).toBeNull();
    expect(a.remainingDuration).toBeNull();
  });
});

describe("P6's codes become the words the viewer reads", () => {
  it("maps each status", () => {
    const rows = [
      row({ task_id: "1", status: "TK_NotStart" }),
      row({ task_id: "2", status: "TK_Active" }),
      row({ task_id: "3", status: "TK_Complete" }),
    ];
    expect(toActivities(programme(), rows, null).map((a) => a.status)).toEqual([
      "Not Started",
      "In Progress",
      "Complete",
    ]);
  });

  it("does not guess at a code it has never seen", () => {
    const [a] = toActivities(programme(), [row({ status: "TK_Invented" })], null);
    expect(a.status).toBe("Unknown");
  });
});

describe("a change becomes a second bar", () => {
  it("draws one bar when nothing has changed", () => {
    const [a] = toActivities(programme(), [row()], null);
    expect(a.bars).toEqual([
      { role: "current", start: "2027-01-04T08:00:00", finish: "2027-01-08T16:00:00" },
    ]);
    expect(a.comparisonStatus).toBeUndefined();
  });

  it("draws where it was and where it is", () => {
    const moved = row({ early_start: "2027-01-11T08:00:00", early_finish: "2027-01-15T16:00:00" });
    const [a] = toActivities(programme(), [moved], diffWith([change()]));

    expect(a.bars).toHaveLength(2);
    expect(a.bars![0]).toEqual({
      role: "baseline",
      start: "2027-01-04T08:00:00",
      finish: "2027-01-08T16:00:00",
    });
    expect(a.bars![1].role).toBe("current");
    expect(a.bars![1].start).toBe("2027-01-11T08:00:00");
  });

  it("states the variance in whole days", () => {
    const moved = row({ early_start: "2027-01-11T08:00:00", early_finish: "2027-01-15T16:00:00" });
    const [a] = toActivities(programme(), [moved], diffWith([change()]));
    expect(a.startVarianceDays).toBe(-7);
    expect(a.finishVarianceDays).toBe(-7);
  });

  it("ignores a change that only moved float, not dates", () => {
    const [a] = toActivities(programme(), [row()], diffWith([change({ moved: false })]));
    expect(a.bars).toHaveLength(1);
    expect(a.comparisonStatus).toBeUndefined();
  });
});

describe("logic", () => {
  const two = [
    row({ task_id: "1", task_code: "A" }),
    row({ task_id: "2", task_code: "B" }),
  ];
  const prog = programme({
    links: [
      { pred_task_id: "1", task_id: "2", pred_type: "PR_FS", lag_hr_cnt: 16 },
    ],
  });

  it("names the other end from each side", () => {
    const [a, b] = toActivities(prog, two, null);
    expect(a.successors).toEqual([
      { activityId: "B", activityName: "An activity", type: "FS", lagDays: 2 },
    ]);
    expect(b.predecessors).toEqual([
      { activityId: "A", activityName: "An activity", type: "FS", lagDays: 2 },
    ]);
    expect(a.predecessors).toEqual([]);
  });

  it("keeps a relationship type it does not recognise rather than dropping it", () => {
    const odd = programme({
      links: [{ pred_task_id: "1", task_id: "2", pred_type: "PR_XX", lag_hr_cnt: 0 }],
    });
    expect(toActivities(odd, two, null)[1].predecessors![0].type).toBe("Unknown");
  });

  it("ignores a link to an activity that is not here", () => {
    const dangling = programme({
      links: [{ pred_task_id: "nope", task_id: "2", pred_type: "PR_FS", lag_hr_cnt: 0 }],
    });
    expect(toActivities(dangling, two, null)[1].predecessors).toEqual([]);
  });
});

describe("the WBS tree", () => {
  it("carries the parent, which is what grouping hangs on", () => {
    const wbs: WbsNode[] = [
      { wbs_id: "root", parent_wbs_id: null, name: "Project", short_name: "P", path: "Project", activity_count: 0 },
      { wbs_id: "w1", parent_wbs_id: "root", name: "Design", short_name: "D", path: "Project / Design", activity_count: 4 },
    ];
    expect(toWbsNodes(wbs)).toEqual([
      { id: "root", parentId: null, name: "Project", shortName: "P" },
      { id: "w1", parentId: "root", name: "Design", shortName: "D" },
    ]);
  });
});

describe("a change asked for but not yet run", () => {
  const asked = {
    task_id: "1",
    task_code: "A-100",
    task_name: "An activity",
    to: "2027-01-18",
    anchor: "start" as const,
    constraint: "CS_MSOA" as const,
    from: "2027-01-04T08:00:00",
    durationHours: null,
    fromDurationHours: 40,
    hoursPerDay: 8,
  };

  it("draws a hollow bar where the activity was asked to go", () => {
    const [a] = toActivities(programme(), [row()], null, [asked]);
    const proposed = a.bars!.find((b) => b.role === "proposed");
    expect(proposed).toBeDefined();
    expect(proposed!.start).toBe("2027-01-18T08:00:00");
  });

  it("keeps the span rather than inventing a finish", () => {
    // The engine has not run, so the real finish on the new dates is not
    // known; stating one would be a date nobody calculated.
    const [a] = toActivities(programme(), [row()], null, [asked]);
    const proposed = a.bars!.find((b) => b.role === "proposed")!;
    const span = (s: string, f: string) =>
      new Date(f).getTime() - new Date(s).getTime();
    expect(span(proposed.start!, proposed.finish!)).toBe(
      span("2027-01-04T08:00:00", "2027-01-08T16:00:00"),
    );
  });

  it("lands on the same time of day in British Summer Time", () => {
    // Read as local time and written back as UTC, a July bar came back an
    // hour early. Run the suite with TZ=Europe/London to see it.
    const [a] = toActivities(
      programme(),
      [row({ early_start: "2027-07-05T08:00:00", early_finish: "2027-07-09T16:00:00" })],
      null,
      [{ ...asked, to: "2027-07-12" }],
    );
    const proposed = a.bars!.find((b) => b.role === "proposed")!;
    expect(proposed.start).toBe("2027-07-12T08:00:00");
    expect(proposed.finish).toBe("2027-07-16T16:00:00");
  });

  it("anchors a finish drag on the finish", () => {
    const [a] = toActivities(programme(), [row()], null, [
      { ...asked, anchor: "finish" as const, to: "2027-01-22" },
    ]);
    const proposed = a.bars!.find((b) => b.role === "proposed")!;
    expect(proposed.finish).toBe("2027-01-22T16:00:00");
  });

  it("leaves the current bar alone: the dates have not actually moved", () => {
    const [a] = toActivities(programme(), [row()], null, [asked]);
    const current = a.bars!.find((b) => b.role === "current")!;
    expect(current.start).toBe("2027-01-04T08:00:00");
  });

  it("adds nothing once there is nothing outstanding", () => {
    const [a] = toActivities(programme(), [row()], null, []);
    expect(a.bars!.some((b) => b.role === "proposed")).toBe(false);
  });

  it("adds nothing for a change that only alters a duration", () => {
    const [a] = toActivities(programme(), [row()], null, [
      { ...asked, to: null, durationHours: 16 },
    ]);
    expect(a.bars!.some((b) => b.role === "proposed")).toBe(false);
  });
});
