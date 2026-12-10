import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { CriticalForceView, specialCase } from "./CriticalForceView";
import type { Activity, CriticalForce, Force, Programme } from "../types";

/**
 * The report a PM reads to decide what to work on. Its zeros matter as much as
 * its pulls: one without a reason says nothing can be done.
 */

afterEach(cleanup);

function activity(task_id: string, task_code: string, over: Partial<Activity> = {}): Activity {
  return {
    task_id,
    task_code,
    task_name: task_code,
    task_type: "TT_Task",
    status: "TK_NotStart",
    wbs_id: null,
    remaining_hours: 40,
    hours_per_day: 8,
    early_start: null,
    early_finish: null,
    total_float: 0,
    is_critical: true,
    constraint: null,
    constraint_date: null,
    ...over,
  };
}

function programme(): Programme {
  return {
    id: "p",
    name: "programme-a.xer",
    data_date: "2026-12-01T00:00:00",
    completion: "2027-11-19T16:00:00",
    hours_per_day: 8,
    activity_count: 4,
    relationship_count: 3,
    critical_count: 2,
    critical_by: "total float",
    limitations: [],
    activities: [
      activity("m", "PA-1730", { task_type: "TT_FinMile" }),
      activity("a", "PA-100"),
      activity("b", "PA-200"),
      activity("c", "PA-300"),
    ],
    wbs: [],
    links: [],
  };
}

function force(over: Partial<Force>): Force {
  return {
    task_id: "a",
    task_code: "PA-100",
    task_name: "Pour slab",
    remaining_hours: 40,
    critical: true,
    driving: true,
    pull_hours: 24,
    finish_after: "2027-11-16T16:00:00",
    held_by: ["PA-200"],
    held_by_constraint: false,
    skipped: null,
    case: null,
    meets_at: [],
    ...over,
  };
}

function result(forces: Force[], over: Partial<CriticalForce> = {}): CriticalForce {
  return {
    milestone_id: "m",
    milestone_code: "PA-1730",
    milestone_name: "Planned Completion",
    finish: "2027-11-19T16:00:00",
    held_by: ["PA-100"],
    held_by_constraint: false,
    forces,
    off_path: 12,
    ...over,
  };
}

const show = (r: CriticalForce) =>
  render(<CriticalForceView programme={programme()} result={r} onClose={() => {}} />);

describe("the critical force report", () => {
  it("leads with the biggest impact", () => {
    show(result([force({}), force({ task_id: "b", task_code: "PA-200", pull_hours: 0 })]));
    expect(screen.getByText("PA-100 Pour slab: PA-1730 finishes 3d earlier.")).toBeDefined();
    expect(screen.getByText(/1 of 2 activities make it finish earlier/)).toBeDefined();
  });

  it("says the figures do not add up", () => {
    show(result([force({})]));
    expect(screen.getByText("Do not add these values.")).toBeDefined();
  });

  it("ranks what brings it in, in days, with what holds it next", () => {
    show(result([force({})]));
    expect(screen.getByText("Activities that make the milestone finish earlier")).toBeDefined();
    expect(screen.getAllByText("3d").length).toBeGreaterThan(0);
    expect(screen.getByText("PA-200")).toBeDefined();
  });

  it("puts every zero under Special cases, with what held the milestone", () => {
    show(
      result([
        force({ pull_hours: 0, held_by: ["PA-200"], case: "separate_chains" }),
        force({ task_id: "b", task_code: "PA-200", pull_hours: 0, held_by: ["PA-100"], case: "separate_chains" }),
      ]),
    );
    expect(screen.getByText("No single activity makes PA-1730 finish earlier.")).toBeDefined();
    expect(screen.getByText("Special cases")).toBeDefined();
    expect(screen.getByText(/2 activities do not. The Special cases section gives the cause for each/)).toBeDefined();
    expect(screen.getAllByText(/do not meet before the data date/)).toHaveLength(2);
  });

  it("lists what was on the path but could not be tested, and why", () => {
    show(result([force({}), force({ task_id: "c", task_code: "PA-300", pull_hours: null, skipped: "the activity has no remaining duration" })]));
    expect(screen.getByText("The activity has no remaining duration.")).toBeDefined();
  });

  it("states how many upstream activities were left untested and why that is safe", () => {
    show(result([force({})]));
    expect(screen.getByText(/12 other activities are before the milestone/)).toBeDefined();
  });
});

describe("each special case", () => {
  const pull = (code: string) => (code === "PA-050" ? "4d" : "-");

  it("points a shared root out, with what cutting it gives", () => {
    const text = specialCase(
      force({ pull_hours: 0, held_by: ["PA-200"], case: "shared_root", meets_at: ["PA-050"] }),
      pull,
    );
    expect(text).toBe(
      "This activity is parallel to PA-200. PA-200 still holds the milestone. These chains start from PA-050. Set that activity to zero instead. This moves all the chains together. PA-050: the milestone finishes 4d earlier.",
    );
  });

  it("says when the chains meet where there is nothing to cut", () => {
    const text = specialCase(
      force({ pull_hours: 0, held_by: ["PA-200"], case: "uncuttable_root", meets_at: ["PA-010"] }),
      pull,
    );
    expect(text).toMatch(/start from PA-010\. PA-010 has no duration to decrease/);
  });

  it("says when the chains never meet", () => {
    const text = specialCase(
      force({ pull_hours: 0, held_by: ["PA-200"], case: "separate_chains" }),
      pull,
    );
    expect(text).toMatch(/do not meet before the data date\. Decrease all the chains together/);
  });

  it("says when the milestone's constraint takes over", () => {
    const text = specialCase(
      force({ pull_hours: 0, held_by: [], held_by_constraint: true, case: "constraint" }),
      pull,
    );
    expect(text).toMatch(/the milestone constraint holds the milestone/);
  });
});

describe("printing the critical force report", () => {
  it("puts the report print layout on while the browser prints, so the whole report prints", () => {
    show(result([force({})]));
    const root = document.documentElement;
    expect(root.classList.contains("gv-report-printing")).toBe(false);
    act(() => {
      window.dispatchEvent(new Event("beforeprint"));
    });
    expect(root.classList.contains("gv-report-printing")).toBe(true);
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(root.classList.contains("gv-report-printing")).toBe(false);
  });
});
