import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ProgrammeView } from "./ProgrammeView";
import type { Activity, Programme } from "../types";

/**
 * The two controls that were built and then left unreachable.
 *
 * `GroupByBuilder` and the table's `colours`/`selection` props were written,
 * unit-tested and never rendered by anything - the view still offered a
 * one-dimension dropdown and no way to paint. Unit tests on the pieces
 * cannot catch that; only mounting the view can.
 */

function activity(over: Partial<Activity> = {}): Activity {
  return {
    task_id: "1",
    task_code: "PA-3530",
    task_name: "Review of survey data",
    task_type: "TT_Task",
    status: "TK_NotStart",
    wbs_id: "w1",
    remaining_hours: 40,
    hours_per_day: 8,
    early_start: "2027-11-15T08:00:00",
    early_finish: "2027-11-19T16:00:00",
    total_float: 0,
    is_critical: true,
    constraint: null,
    constraint_date: null,
    ...over,
  };
}

const ROWS: Activity[] = [
  activity(),
  activity({
    task_id: "2",
    task_code: "PA-3540",
    task_name: "Issue survey report",
    status: "TK_Active",
    total_float: 80,
    is_critical: false,
  }),
];

function programme(): Programme {
  return {
    id: "p",
    name: "programme-a.xer",
    data_date: "2026-12-01T00:00:00",
    completion: "2027-11-19T16:00:00",
    hours_per_day: 8,
    activity_count: ROWS.length,
    relationship_count: 0,
    critical_count: 1,
    critical_by: "total float",
    limitations: [],
    activities: ROWS,
    wbs: [
      {
        wbs_id: "w1",
        parent_wbs_id: null,
        name: "Surveys",
        short_name: "SUR",
        path: "Surveys",
        activity_count: ROWS.length,
      },
    ],
    links: [],
  };
}

function view() {
  return render(
    <ProgrammeView
      programme={programme()}
      rows={ROWS}
      diff={null}
      unrunEdits={[]}
      changeNote={null}
      onSelect={() => {}}
      onPush={() => {}}
    />
  );
}

/** jsdom has no ResizeObserver; the grid measures its own width with one. */
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
});

beforeEach(() => {
  localStorage.clear();
});

describe("grouping", () => {
  it("offers the builder rather than a single-choice dropdown", () => {
    view();
    expect(screen.getByRole("button", { name: /Group by: WBS/ })).toBeTruthy();
  });

  it("takes more than one dimension, in the order they were picked", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: /Group by: WBS/ }));
    fireEvent.click(screen.getByLabelText("Status", { selector: "input" }));
    expect(screen.getByRole("button", { name: /Group by: WBS → Status/ })).toBeTruthy();
  });

  it("will not let the last dimension go, which would empty the tree", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: /Group by: WBS/ }));
    const wbs = screen.getByLabelText("WBS", { selector: "input" }) as HTMLInputElement;
    expect(wbs.disabled).toBe(true);
  });
});

describe("colouring", () => {
  it("hides the palette until the user is selecting", () => {
    view();
    expect(screen.queryByLabelText("Paint Teal")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect(screen.getByLabelText("Paint Teal")).toBeTruthy();
  });

  it("cannot paint nothing", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    expect((screen.getByLabelText("Paint Teal") as HTMLButtonElement).disabled).toBe(true);
  });

  it("drops the selection on leaving selection mode", () => {
    view();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(screen.getByRole("button", { name: /^Selecting/ }));
    expect(screen.getByRole("button", { name: "Select" })).toBeTruthy();
  });
});
