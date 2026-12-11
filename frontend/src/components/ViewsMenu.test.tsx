import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DetectedDiscipline } from "../views/disciplines";
import type { SavedView } from "../views/savedViews";
import { ViewsMenu } from "./ViewsMenu";

afterEach(cleanup);

const civil: SavedView = {
  name: "Civil look",
  groupBy: ["WBS"],
  sort: [],
  filters: { criticality: "critical" },
  zoom: "Weeks",
};

const found: DetectedDiscipline[] = [
  { name: "Civil", source: "code", codeType: "Discipline", activityCount: 40, filters: { codes: { Discipline: ["Civil"] }, wbsIds: [] } },
  { name: "Fit Out", source: "wbs", activityCount: 12, filters: { codes: {}, wbsIds: ["w9"] } },
];

function show(overrides: Partial<Parameters<typeof ViewsMenu>[0]> = {}) {
  const props = {
    views: [civil],
    activeName: null,
    modified: false,
    projectLabel: "project EGL3-4",
    onApplyDefault: vi.fn(),
    onApply: vi.fn(),
    onSave: vi.fn(),
    onDelete: vi.fn(),
    detectDisciplines: vi.fn(() => found),
    onCreateDisciplineViews: vi.fn(),
    ...overrides,
  };
  render(<ViewsMenu {...props} />);
  fireEvent.click(screen.getByRole("button", { name: /View:/ }));
  return props;
}

describe("ViewsMenu", () => {
  it("names the open view on the button, and marks it when changed", () => {
    render(
      <ViewsMenu
        views={[civil]}
        activeName="Civil look"
        modified
        projectLabel="x"
        onApplyDefault={vi.fn()}
        onApply={vi.fn()}
        onSave={vi.fn()}
        onDelete={vi.fn()}
        detectDisciplines={() => []}
        onCreateDisciplineViews={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: /View:/ });
    expect(button.textContent).toContain("Civil look");
    expect(button.textContent).toContain("*");
  });

  it("lists the default and the saved views, with what each filters", () => {
    show();
    expect(screen.getAllByText("Default")).toHaveLength(2); // the button and the list
    expect(screen.getByText("Civil look")).toBeDefined();
    expect(screen.getByText(/critical only/)).toBeDefined();
  });

  it("opens a view", () => {
    const props = show();
    fireEvent.click(screen.getByText("Civil look"));
    expect(props.onApply).toHaveBeenCalledWith(civil);
  });

  it("saves what is on screen under a name", () => {
    const props = show();
    fireEvent.change(screen.getByLabelText("View name"), { target: { value: "  Next 6 weeks " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(props.onSave).toHaveBeenCalledWith("Next 6 weeks");
  });

  it("asks before replacing a view with the same name", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const props = show();
    fireEvent.change(screen.getByLabelText("View name"), { target: { value: "Civil look" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(confirm).toHaveBeenCalled();
    expect(props.onSave).not.toHaveBeenCalled();
    confirm.mockRestore();
  });

  it("deletes only after a yes", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const props = show();
    fireEvent.click(screen.getByRole("button", { name: "Delete view Civil look" }));
    expect(props.onDelete).toHaveBeenCalledWith("Civil look");
    confirm.mockRestore();
  });

  it("does not look for disciplines until asked", () => {
    const props = show();
    expect(props.detectDisciplines).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Suggest views by discipline" }));
    expect(props.detectDisciplines).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Fit Out")).toBeDefined();
  });

  it("creates the ticked discipline views", () => {
    const props = show();
    fireEvent.click(screen.getByRole("button", { name: "Suggest views by discipline" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Fit Out/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create 1 view" }));
    expect(props.onCreateDisciplineViews).toHaveBeenCalledWith([found[0]]);
  });

  it("leaves a discipline that already has a view unticked", () => {
    show({ views: [{ ...civil, name: "Discipline: Civil" }] });
    fireEvent.click(screen.getByRole("button", { name: "Suggest views by discipline" }));
    expect((screen.getByRole("checkbox", { name: /Civil/ }) as HTMLInputElement).checked).toBe(false);
  });

  it("says so when the programme has no disciplines", () => {
    show({ detectDisciplines: vi.fn(() => []) });
    fireEvent.click(screen.getByRole("button", { name: "Suggest views by discipline" }));
    expect(screen.getByText(/No disciplines found/)).toBeDefined();
  });
});
