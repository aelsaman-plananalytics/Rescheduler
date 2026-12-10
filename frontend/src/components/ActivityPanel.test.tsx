import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActivityPanel } from "./ActivityPanel";
import type { Activity } from "../types";

afterEach(cleanup);

const imported: Activity = {
  task_id: "a",
  task_code: "PA-100",
  task_name: "Pour slab",
  task_type: "TT_Task",
  status: "TK_Active",
  wbs_id: "w",
  remaining_hours: 24,
  original_hours: 40,
  percent_complete: 40,
  hours_per_day: 8,
  early_start: "2027-01-04T08:00:00",
  early_finish: "2027-01-06T16:00:00",
  total_float: 16,
  is_critical: false,
  constraint: "CS_MSOA",
  constraint_date: "2027-01-04T08:00:00",
};

function show(now: Activity = imported, baseline = null as Parameters<typeof ActivityPanel>[0]["baseline"]) {
  const onClose = vi.fn();
  render(
    <ActivityPanel
      imported={imported}
      now={now}
      wbs={[{ wbs_id: "w", parent_wbs_id: null, name: "Frame", short_name: "FRM", path: "Demo / Frame", activity_count: 1 }]}
      baseline={baseline}
      predecessorCount={2}
      successorCount={3}
      onClose={onClose}
    />,
  );
  return onClose;
}

describe("the activity details", () => {
  it("shows what a planner looks up", () => {
    show();
    expect(screen.getByText("PA-100")).toBeDefined();
    expect(screen.getByText("Pour slab")).toBeDefined();
    expect(screen.getByText("Demo / Frame")).toBeDefined();
    expect(screen.getByText("40%")).toBeDefined();
    expect(screen.getByText("5d")).toBeDefined();
    expect(screen.getByText("3d")).toBeDefined();
    expect(screen.getByText(/Start On or After/)).toBeDefined();
  });

  it("shows where it was imported too, once a reschedule has moved it", () => {
    show({ ...imported, early_start: "2027-01-11T08:00:00", early_finish: "2027-01-13T16:00:00" });
    expect(screen.getByText("As imported")).toBeDefined();
  });

  it("leaves that out when nothing has moved it", () => {
    show();
    expect(screen.queryByText("As imported")).toBeNull();
  });

  it("shows the baseline dates when a baseline is loaded", () => {
    show(imported, {
      key: "a",
      bl_start: "2027-01-04T08:00:00",
      bl_finish: "2027-01-08T16:00:00",
      start_variance_hours: 0,
      finish_variance_hours: 16,
    });
    expect(screen.getByText("Against the baseline")).toBeDefined();
  });

  it("closes", () => {
    const onClose = show();
    fireEvent.click(screen.getByLabelText("Close activity details"));
    expect(onClose).toHaveBeenCalled();
  });
});
