import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CriticalForcePanel } from "./CriticalForcePanel";
import type { Activity } from "../types";

afterEach(cleanup);

const milestone = {
  task_id: "m",
  task_code: "PA-1730",
  task_name: "Planned Completion",
  task_type: "TT_FinMile",
} as Activity;

function show(running: { done: number; total: number } | null, onCancel = () => {}) {
  render(
    <CriticalForcePanel
      milestone={milestone}
      running={running}
      error={null}
      onRun={() => {}}
      onCancel={onCancel}
    />,
  );
}

describe("the critical force panel", () => {
  it("offers a run when none is going", () => {
    show(null);
    expect(screen.getByText("Run critical force")).toBeDefined();
  });

  it("shows how far a run has got", () => {
    show({ done: 120, total: 340 });
    expect(screen.getByText("Step 2: test activity 120 of 340")).toBeDefined();
    expect(screen.queryByText("Run critical force")).toBeNull();
  });

  it("says what it is doing before the count is known", () => {
    show({ done: 0, total: 0 });
    expect(screen.getByText("Step 1: find the driving paths")).toBeDefined();
  });

  it("can be stopped", () => {
    const onCancel = vi.fn();
    show({ done: 1, total: 3 }, onCancel);
    fireEvent.click(screen.getByText("Stop"));
    expect(onCancel).toHaveBeenCalled();
  });
});
