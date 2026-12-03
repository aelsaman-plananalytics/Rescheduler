import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ReportView } from "./ReportView";
import type { AppliedMove } from "./ReportView";
import type { Activity, Diff, Limitation, Programme } from "../types";

/**
 * The report is the thing that leaves the tool, so it has to stand on its own
 * in front of someone who does not have the programme open. These cover what
 * the browser cannot easily show: a change that breaks the programme, and a
 * programme the tool cannot fully account for.
 */

const activity: Activity = {
  task_id: "1",
  task_code: "PA-3530",
  task_name: "Review of survey data",
  task_type: "TT_Task",
  status: "TK_NotStart",
  remaining_hours: 40,
  early_start: "2027-11-15T08:00:00",
  early_finish: "2027-11-19T16:00:00",
  total_float: 0,
  is_critical: true,
  constraint: null,
  constraint_date: null,
};

function programme(limitations: Limitation[] = []): Programme {
  return {
    id: "p",
    name: "programme-a.xer",
    data_date: "2026-12-01T00:00:00",
    completion: "2027-11-19T16:00:00",
    hours_per_day: 8,
    activity_count: 432,
    relationship_count: 569,
    critical_count: 2,
    critical_by: "total float",
    limitations,
    activities: [activity],
  };
}

function diff(over: Partial<Diff> = {}): Diff {
  return {
    completion_before: "2027-11-19T16:00:00",
    completion_after: "2027-11-26T16:00:00",
    slip_hours: 40,
    slip_days: 5,
    replaced_constraint: null,
    moved_count: 1,
    unchanged_count: 189,
    changes: [
      {
        task_id: "1",
        task_code: "PA-3530",
        task_name: "Review of survey data",
        early_start_before: "2027-11-15T08:00:00",
        early_start_after: "2027-11-22T08:00:00",
        early_finish_before: "2027-11-19T16:00:00",
        early_finish_after: "2027-11-26T16:00:00",
        total_float_before: 0,
        total_float_after: 0,
        float_lost: 0,
        critical_before: true,
        critical_after: true,
        moved: true,
        became_critical: false,
        went_negative: false,
      },
    ],
    newly_critical: [],
    newly_negative: [],
    ...over,
  };
}

const move: AppliedMove = { activity, anchor: "start", hard: false };

function show(p = programme(), d = diff(), m = move) {
  render(<ReportView programme={p} move={m} diff={d} onClose={() => {}} />);
}

describe("the document stands on its own", () => {
  it("names the programme, the data date and when it was prepared", () => {
    show();
    expect(screen.getByText("programme-a.xer")).toBeDefined();
    expect(screen.getByText("01 Dec 2026 00:00")).toBeDefined();
  });

  it("describes the change, not only its consequences", () => {
    show();
    expect(screen.getByText(/Start moved from/)).toBeDefined();
    // Once naming the change, once in the table of what moved.
    expect(screen.getAllByText("PA-3530")).toHaveLength(2);
  });

  it("states the basis the figures rest on", () => {
    show();
    expect(screen.getByText(/reproducing Primavera P6/)).toBeDefined();
    expect(screen.getByText(/Criticality is taken from/)).toBeDefined();
  });

  it("says the programme of record is untouched", () => {
    show();
    expect(
      screen.getByText(/no schedule file has been modified/),
    ).toBeDefined();
  });

  it("says which kind of constraint was applied", () => {
    show();
    expect(screen.getByText(/start-on-or-after constraint/)).toBeDefined();

    render(
      <ReportView
        programme={programme()}
        move={{ ...move, hard: true }}
        diff={diff()}
        onClose={() => {}}
      />,
    );
    expect(screen.getAllByText(/mandatory date/).length).toBeGreaterThan(0);
  });
});

describe("a change that breaks the programme", () => {
  const broken = diff({
    completion_after: "2027-11-15T08:00:00",
    slip_hours: -40,
    slip_days: -5,
    newly_negative: ["PA-3460", "PA-3530"],
  });

  it("does not let an earlier finish read as good news", () => {
    show(programme(), broken, { ...move, hard: true });
    expect(screen.getByText(/5 days earlier/)).toBeDefined();
    expect(
      screen.getByText(/the programme as shown cannot be built/),
    ).toBeDefined();
  });

  it("names the activities that went negative", () => {
    show(programme(), broken, { ...move, hard: true });
    expect(screen.getByText("PA-3460, PA-3530")).toBeDefined();
  });
});

describe("a programme the tool cannot fully account for", () => {
  const unsupported: Limitation = {
    code: "loe",
    severity: "unsupported",
    message: "3 level-of-effort activities are scheduled as ordinary tasks.",
    count: 3,
  };
  const unverified: Limitation = {
    code: "multiple_calendars",
    severity: "unverified",
    message: "This programme uses 2 calendars.",
    count: 2,
  };

  it("carries what it could not account for into the document", () => {
    show(programme([unsupported]));
    expect(screen.getByText("Not accounted for")).toBeDefined();
    expect(screen.getByText(unsupported.message)).toBeDefined();
    expect(screen.getByText(/should not be relied/)).toBeDefined();
  });

  it("keeps unverified separate from wrong", () => {
    show(programme([unsupported, unverified]));
    expect(screen.getByText("Not accounted for")).toBeDefined();
    expect(screen.getByText("Implemented but unverified")).toBeDefined();
    expect(screen.getByText(unverified.message)).toBeDefined();
  });

  it("says nothing when there is nothing to say", () => {
    show();
    expect(screen.queryByText("Not accounted for")).toBeNull();
    expect(screen.queryByText("Implemented but unverified")).toBeNull();
  });
});
