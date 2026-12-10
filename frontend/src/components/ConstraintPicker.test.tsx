import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ChangeSetPanel } from "./ChangeSetPanel";
import type { PendingEdit } from "../types";

/** Each change's constraint can be adjusted where the change is listed. */

afterEach(cleanup);

const edit: PendingEdit = {
  task_id: "a",
  task_code: "PA-100",
  task_name: "Pour slab",
  to: "2027-01-11",
  anchor: "start",
  constraint: "CS_MSOA",
  from: "2027-01-06T08:00:00",
  durationHours: null,
  fromDurationHours: 40,
  hoursPerDay: 8,
};

function show(e: PendingEdit = edit, own = false) {
  const onConstraintChange = vi.fn();
  const onSelect = vi.fn();
  render(
    <ChangeSetPanel
      edits={[e]}
      links={[]}
      busy={false}
      unrun
      selectedId={null}
      onReschedule={() => {}}
      onSelect={onSelect}
      onRemove={() => {}}
      onRemoveLink={() => {}}
      onClear={() => {}}
      onConstraintChange={onConstraintChange}
      hasOwnConstraint={() => own}
    />,
  );
  return { onConstraintChange, onSelect };
}

describe("a change's constraint in the change list", () => {
  it("shows the constraint and its date", () => {
    show();
    expect((screen.getByLabelText("Constraint for PA-100") as HTMLSelectElement).value).toBe("CS_MSOA");
    expect((screen.getByLabelText("Date for PA-100") as HTMLInputElement).value).toBe("2027-01-11");
  });

  it("asks for a different constraint", () => {
    const { onConstraintChange, onSelect } = show();
    fireEvent.change(screen.getByLabelText("Constraint for PA-100"), { target: { value: "CS_MANDSTART" } });
    expect(onConstraintChange).toHaveBeenCalledWith("a", { constraint: "CS_MANDSTART" });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("asks for a new date", () => {
    const { onConstraintChange } = show();
    fireEvent.change(screen.getByLabelText("Date for PA-100"), { target: { value: "2027-01-18" } });
    expect(onConstraintChange).toHaveBeenCalledWith("a", { day: "2027-01-18" });
  });

  it("can drop the constraint, and says the date will then be put back", () => {
    const { onConstraintChange } = show({ ...edit, constraint: null });
    expect(screen.getByText("No constraint, so it will be put back")).toBeDefined();
    fireEvent.change(screen.getByLabelText("Constraint for PA-100"), { target: { value: "CS_MSO" } });
    expect(onConstraintChange).toHaveBeenCalledWith("a", { constraint: "CS_MSO" });
  });

  it("offers to take off a constraint only where the activity has one", () => {
    show();
    expect(screen.queryByText("Remove constraint")).toBeNull();
    cleanup();
    show(edit, true);
    expect(screen.getByText("Remove constraint")).toBeDefined();
  });

  it("has no date for as late as possible", () => {
    show({ ...edit, to: null, constraint: "CS_ALAP" });
    expect(screen.queryByLabelText("Date for PA-100")).toBeNull();
  });
});

describe("a logic change in the change list", () => {
  it("gives its lag in days, as P6 does", () => {
    render(
      <ChangeSetPanel
        edits={[]}
        links={[
          {
            pred_task_id: "a",
            task_id: "b",
            pred_type: "PR_FS",
            lag_hr_cnt: 16,
            action: "add",
            pred_code: "PA-100",
            task_code: "PA-200",
            hoursPerDay: 8,
          },
        ]}
        busy={false}
        unrun
        selectedId={null}
        onReschedule={() => {}}
        onSelect={() => {}}
        onRemove={() => {}}
        onRemoveLink={() => {}}
        onClear={() => {}}
      />,
    );
    expect(screen.getByText(/with 2d lag/)).toBeDefined();
  });
});
