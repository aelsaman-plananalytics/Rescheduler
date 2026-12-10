import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MovePanel } from "./MovePanel";
import { pulledBack } from "./DiffPanel";
import type { Activity } from "../types";

/**
 * A date only holds in P6 if a constraint holds it, and the panel has to say
 * so before the reschedule does.
 */

afterEach(cleanup);

const activity = {
  task_id: "a",
  task_code: "PA-100",
  task_name: "Pour slab",
  task_type: "TT_Task",
  status: "TK_NotStart",
  remaining_hours: 40,
  hours_per_day: 8,
  early_start: "2027-01-04T08:00:00",
  early_finish: "2027-01-08T16:00:00",
  total_float: 0,
  constraint: null,
  constraint_date: null,
} as unknown as Activity;

function show(over: Partial<Activity> = {}) {
  const onApply = vi.fn();
  render(
    <MovePanel
      activity={{ ...activity, ...over }}
      pending={undefined}
      busy={false}
      onApply={onApply}
      onRemove={() => {}}
      onReset={() => {}}
    />,
  );
  return onApply;
}

const pick = (value: string) =>
  fireEvent.change(screen.getByLabelText("Constraint"), { target: { value } });
const add = () => fireEvent.click(screen.getByText("Add change"));

describe("the move panel", () => {
  it("says a date with no constraint will be put back", () => {
    show();
    expect(screen.getByText(/the reschedule puts it straight back/)).toBeDefined();
  });

  it("sends a plain move with no constraint", () => {
    const onApply = show();
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-01-11" } });
    add();
    expect(onApply).toHaveBeenCalledWith("2027-01-11", "start", null, null, undefined);
  });

  it("sends the constraint picked, at the end it is about", () => {
    const onApply = show();
    pick("CS_MEOB");
    fireEvent.change(screen.getByLabelText("Finish date"), { target: { value: "2027-01-15" } });
    add();
    expect(onApply).toHaveBeenCalledWith("2027-01-15", "finish", "CS_MEOB", null, undefined);
  });

  it("counts a constraint on today's date as a change", () => {
    const onApply = show();
    pick("CS_MSO");
    add();
    expect(onApply).toHaveBeenCalledWith("2027-01-04", "start", "CS_MSO", null, undefined);
  });

  it("asks for no date for as late as possible", () => {
    const onApply = show();
    pick("CS_ALAP");
    expect(screen.queryByLabelText("Start date")).toBeNull();
    add();
    expect(onApply).toHaveBeenCalledWith(null, "start", "CS_ALAP", null, undefined);
  });

  it("explains each constraint", () => {
    show();
    pick("CS_MANDSTART");
    expect(screen.getByText(/Overrides the logic/)).toBeDefined();
    expect(screen.getByText(/Nothing is scheduled before the data date/)).toBeDefined();
  });

  it("names an existing constraint in words", () => {
    show({ constraint: "CS_MSOA", constraint_date: "2027-01-11T08:00:00" } as Partial<Activity>);
    expect(screen.getByText(/Already constrained: Start On or After/)).toBeDefined();
  });
});

describe("a date the reschedule put back", () => {
  it("says where it went and what put it there", () => {
    expect(
      pulledBack({
        task_id: "a",
        task_code: "PA-100",
        anchor: "start",
        asked: "2027-01-11T08:00:00",
        scheduled: "2027-01-06T08:00:00",
        held_by: ["PA-050"],
      }),
    ).toMatch(/^PA-100: asked to start .* scheduled .* - driven by PA-050\.$/);
  });

  it("names the data date when nothing upstream holds it", () => {
    expect(
      pulledBack({
        task_id: "a",
        task_code: "PA-100",
        anchor: "start",
        asked: "2026-12-28T08:00:00",
        scheduled: "2027-01-04T08:00:00",
        held_by: [],
      }),
    ).toMatch(/held at the data date\.$/);
  });
});

describe("a change edited from the change list", () => {
  it("is followed by the panel", () => {
    const pending = {
      task_id: "a",
      task_code: "PA-100",
      task_name: "Pour slab",
      to: "2027-01-11",
      anchor: "start" as const,
      constraint: "CS_MSOA" as const,
      from: "2027-01-04T08:00:00",
      durationHours: null,
      fromDurationHours: 40,
      hoursPerDay: 8,
    };
    const props = { activity, busy: false, onApply: () => {}, onRemove: () => {}, onReset: () => {} };
    const { rerender } = render(<MovePanel {...props} pending={pending} />);
    expect((screen.getByLabelText("Constraint") as HTMLSelectElement).value).toBe("CS_MSOA");
    rerender(<MovePanel {...props} pending={{ ...pending, constraint: "CS_MSO", to: "2027-01-18" }} />);
    expect((screen.getByLabelText("Constraint") as HTMLSelectElement).value).toBe("CS_MSO");
    expect((screen.getByLabelText("Start date") as HTMLInputElement).value).toBe("2027-01-18");
  });
});

describe("the secondary constraint", () => {
  it("is offered beside an on-or-after primary, as the other limit of a window", () => {
    show();
    expect(screen.queryByLabelText("Secondary constraint")).toBeNull();
    pick("CS_MSOA");
    const options = [...(screen.getByLabelText("Secondary constraint") as HTMLSelectElement).options].map(
      (o) => o.value,
    );
    expect(options).toEqual(["", "CS_MSOB", "CS_MEOB"]);
  });

  it("is not offered beside a primary that cannot have one", () => {
    show();
    pick("CS_MANDSTART");
    expect(screen.queryByLabelText("Secondary constraint")).toBeNull();
  });

  it("is sent with its date", () => {
    const onApply = show();
    pick("CS_MSOA");
    fireEvent.change(screen.getByLabelText("Secondary constraint"), { target: { value: "CS_MEOB" } });
    fireEvent.change(screen.getByLabelText("Secondary constraint date"), { target: { value: "2027-01-22" } });
    add();
    expect(onApply).toHaveBeenCalledWith("2027-01-04", "start", "CS_MSOA", null, {
      constraint2: "CS_MEOB",
      day2: "2027-01-22",
    });
  });

  it("can be set on its own beside the activity's own primary", () => {
    const onApply = show({ constraint: "CS_MSOA", constraint_date: "2027-01-04T08:00:00" } as Partial<Activity>);
    fireEvent.change(screen.getByLabelText("Secondary constraint"), { target: { value: "CS_MEOB" } });
    add();
    expect(onApply).toHaveBeenCalledWith(null, "start", null, null, {
      constraint2: "CS_MEOB",
      day2: "2027-01-08",
    });
  });

  it("is taken off by picking None", () => {
    const onApply = show({
      constraint: "CS_MSOA",
      constraint_date: "2027-01-04T08:00:00",
      constraint2: "CS_MEOB",
      constraint_date2: "2027-01-22T16:00:00",
    } as Partial<Activity>);
    fireEvent.change(screen.getByLabelText("Secondary constraint"), { target: { value: "" } });
    add();
    expect(onApply).toHaveBeenCalledWith(null, "start", null, null, { constraint2: "CS_NONE", day2: null });
  });

  it("says it comes off when the new primary cannot have one", () => {
    show({
      constraint: "CS_MSOA",
      constraint_date: "2027-01-04T08:00:00",
      constraint2: "CS_MEOB",
      constraint_date2: "2027-01-22T16:00:00",
    } as Partial<Activity>);
    pick("CS_MANDSTART");
    expect(screen.getByText(/comes off with this one/)).toBeDefined();
  });
});
