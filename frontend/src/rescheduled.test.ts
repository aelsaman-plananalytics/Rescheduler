import { describe, expect, it } from "vitest";

import { rescheduled } from "./rescheduled";
import type { Activity, Change, Diff } from "./types";

/**
 * Composing the baseline with a change. Getting this wrong shows pre-move
 * dates beside an impact panel describing a move - every figure correct, and
 * the screen as a whole saying something false.
 */

function activity(over: Partial<Activity> = {}): Activity {
  return {
    task_id: "1",
    task_code: "A",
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

function change(over: Partial<Change> = {}): Change {
  return {
    task_id: "1",
    task_code: "A",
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

function diff(changes: Change[]): Diff {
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

describe("composing a change onto the baseline", () => {
  it("takes the dates from after the change", () => {
    const [a] = rescheduled([activity()], diff([change()]));
    expect(a.early_start).toBe("2027-01-11T08:00:00");
    expect(a.early_finish).toBe("2027-01-15T16:00:00");
  });

  it("takes the float and criticality too", () => {
    const [a] = rescheduled(
      [activity()],
      diff([change({ total_float_after: 0, critical_after: true })]),
    );
    expect(a.total_float).toBe(0);
    expect(a.is_critical).toBe(true);
  });

  it("leaves activities the change did not touch alone", () => {
    const untouched = activity({ task_id: "2", task_code: "B" });
    const [, b] = rescheduled([activity(), untouched], diff([change()]));
    expect(b).toBe(untouched);
  });

  it("updates an activity whose float moved but whose dates did not", () => {
    const [a] = rescheduled(
      [activity()],
      diff([
        change({
          moved: false,
          early_start_after: "2027-01-04T08:00:00",
          early_finish_after: "2027-01-08T16:00:00",
          total_float_after: 16,
        }),
      ]),
    );
    expect(a.early_start).toBe("2027-01-04T08:00:00");
    expect(a.total_float).toBe(16);
  });

  it("gives back the baseline when nothing has been changed", () => {
    const baseline = [activity()];
    expect(rescheduled(baseline, null)).toBe(baseline);
    expect(rescheduled(baseline, diff([]))).toBe(baseline);
  });

  it("does not modify the baseline it was given", () => {
    const baseline = [activity()];
    rescheduled(baseline, diff([change()]));
    expect(baseline[0].early_start).toBe("2027-01-04T08:00:00");
  });
});
