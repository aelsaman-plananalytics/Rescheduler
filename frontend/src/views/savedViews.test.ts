import { describe, expect, test } from "vitest";

import type { FilterPanelState } from "../FilterPanel";
import { deleteView, loadViews, sameConfig, saveView, type SavedView } from "./savedViews";

function memory() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const DEFAULTS = {
  search: "",
  status: "incomplete",
  criticality: "",
  milestonesOnly: false,
  weeks: "",
  floatUnder: "",
  overdue: false,
  startFrom: "",
  startTo: "",
  finishFrom: "",
  finishTo: "",
  wbsIds: [],
  codes: {},
  activityIds: [],
} as FilterPanelState;

function view(name: string, extra: Partial<SavedView> = {}): SavedView {
  return { name, groupBy: ["WBS"], sort: [], filters: {}, zoom: "Months", ...extra };
}

describe("saved views", () => {
  test("a saved view comes back for the same project", () => {
    const store = memory();
    saveView("EGL3-4", [], view("Civil look"), store);
    expect(loadViews("EGL3-4", store).map((v) => v.name)).toEqual(["Civil look"]);
  });

  test("views are kept per project", () => {
    const store = memory();
    saveView("EGL3-4", [], view("Mine"), store);
    expect(loadViews("OTHER", store)).toEqual([]);
  });

  test("saving under an existing name replaces it where it stands", () => {
    const store = memory();
    let views = saveView("P", [], view("A"), store);
    views = saveView("P", views, view("B"), store);
    views = saveView("P", views, view("A", { zoom: "Weeks" }), store);
    expect(views.map((v) => [v.name, v.zoom])).toEqual([
      ["A", "Weeks"],
      ["B", "Months"],
    ]);
  });

  test("delete removes it from storage too", () => {
    const store = memory();
    const views = saveView("P", [], view("A"), store);
    deleteView("P", views, "A", store);
    expect(loadViews("P", store)).toEqual([]);
  });

  test("a damaged entry is dropped, not repaired", () => {
    const store = memory();
    store.setItem("rescheduler.views.v1.P", JSON.stringify([view("Good"), { name: "Bad" }]));
    expect(loadViews("P", store).map((v) => v.name)).toEqual(["Good"]);
    store.setItem("rescheduler.views.v1.P", "not json");
    expect(loadViews("P", store)).toEqual([]);
  });

  test("no storage at all is not an error", () => {
    expect(loadViews("P", null)).toEqual([]);
    expect(saveView("P", [], view("A"), null).map((v) => v.name)).toEqual(["A"]);
  });

  test("an arrangement matches a view saved with fewer filter fields", () => {
    expect(sameConfig(view("A"), { ...view("x"), filters: { ...DEFAULTS } }, DEFAULTS)).toBe(true);
    expect(sameConfig(view("A"), view("A", { filters: { search: "pour" } }), DEFAULTS)).toBe(false);
    expect(sameConfig(view("A"), view("A", { zoom: "Weeks" }), DEFAULTS)).toBe(false);
  });
});
