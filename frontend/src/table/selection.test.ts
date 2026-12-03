import { describe, expect, it } from "vitest";
import { buildGroupTree } from "../grouping/engine";
import type { Activity, WbsNode } from "../grouping/types";
import { flattenTree, type FlatRow } from "./flattenTree";
import {
  activityIdsUnderGroup,
  addAll,
  allSelected,
  removeAll,
  selectRange,
  someSelected,
  toggle,
  visibleActivityIds,
} from "./selection";

const WBS: WbsNode[] = [
  { id: "w1", parentId: null, name: "Project", shortName: "PRJ" },
  { id: "w2", parentId: "w1", name: "Design", shortName: "DES" },
  { id: "w3", parentId: "w2", name: "Civil", shortName: "CIV" },
  { id: "w4", parentId: "w1", name: "Build", shortName: "BLD" },
];

const ACTIVITIES: Activity[] = [
  { activityId: "A1", wbsId: "w3" },
  { activityId: "A2", wbsId: "w3" },
  { activityId: "A3", wbsId: "w3" },
  { activityId: "B1", wbsId: "w4" },
  { activityId: "B2", wbsId: "w4" },
];

const GROUPS = buildGroupTree(ACTIVITIES, WBS, ["WBS"]);

function rowsWith(collapsed: string[] = []): FlatRow[] {
  return flattenTree(GROUPS, ACTIVITIES, new Set(collapsed));
}

describe("toggle", () => {
  it("adds then removes, and is additive rather than replacing", () => {
    let sel = toggle("A1", new Set());
    sel = toggle("A2", sel);
    expect([...sel].sort()).toEqual(["A1", "A2"]);
    sel = toggle("A1", sel);
    expect([...sel]).toEqual(["A2"]);
  });

  it("does not mutate the selection it was given", () => {
    const before = new Set(["A1"]);
    toggle("A2", before);
    expect([...before]).toEqual(["A1"]);
  });
});

describe("selectRange", () => {
  const rows = rowsWith();

  it("selects the activities between the two endpoints inclusive", () => {
    expect([...selectRange(rows, "A1", "A3", new Set())].sort()).toEqual(["A1", "A2", "A3"]);
  });

  it("gives the same set regardless of drag direction", () => {
    const down = [...selectRange(rows, "A1", "A3", new Set())].sort();
    const up = [...selectRange(rows, "A3", "A1", new Set())].sort();
    expect(up).toEqual(down);
  });

  it("skips the group rows sitting inside the span", () => {
    // A3 -> B1 crosses the "Build" group header row; only activities land in
    // the selection, never a group id.
    expect([...selectRange(rows, "A3", "B1", new Set())].sort()).toEqual(["A3", "B1"]);
  });

  it("adds to an existing selection instead of replacing it", () => {
    expect([...selectRange(rows, "B1", "B2", new Set(["A1"]))].sort()).toEqual(["A1", "B1", "B2"]);
  });

  it("selects just the one activity when both endpoints are the same row", () => {
    expect([...selectRange(rows, "A2", "A2", new Set())]).toEqual(["A2"]);
  });

  it("leaves the selection alone when an endpoint is no longer visible", () => {
    // Collapsing Civil removes A1-A3 from the rows, so an anchor left over
    // from before the collapse must not silently select a different span.
    const collapsedRows = rowsWith(["g3"]);
    const before = new Set(["B1"]);
    expect(selectRange(collapsedRows, "A1", "B2", before)).toBe(before);
  });

  it("ignores a group id passed as an endpoint", () => {
    const before = new Set<string>();
    expect(selectRange(rows, "g3", "B1", before)).toBe(before);
  });
});

describe("activityIdsUnderGroup", () => {
  it("returns activities from the whole subtree, not just direct children", () => {
    // g1 is the root "Project" group; its activities sit two levels down.
    expect(activityIdsUnderGroup("g1", GROUPS).sort()).toEqual(["A1", "A2", "A3", "B1", "B2"]);
  });

  it("returns only that branch for a deeper group", () => {
    const civil = GROUPS.find((g) => g.label === "Civil")!;
    expect(activityIdsUnderGroup(civil.id, GROUPS).sort()).toEqual(["A1", "A2", "A3"]);
  });

  it("works for a collapsed group, which is the whole point", () => {
    // Nothing under Civil is on screen here, and selecting it must still
    // mean its three activities.
    const rows = rowsWith(["g3"]);
    expect(visibleActivityIds(rows)).toEqual(["B1", "B2"]);
    const civil = GROUPS.find((g) => g.label === "Civil")!;
    expect(activityIdsUnderGroup(civil.id, GROUPS).sort()).toEqual(["A1", "A2", "A3"]);
  });

  it("returns nothing for an unknown group id", () => {
    expect(activityIdsUnderGroup("nope", GROUPS)).toEqual([]);
  });
});

describe("addAll / removeAll", () => {
  it("adds a whole group's worth in one step", () => {
    const civil = GROUPS.find((g) => g.label === "Civil")!;
    const sel = addAll(activityIdsUnderGroup(civil.id, GROUPS), new Set(["B1"]));
    expect([...sel].sort()).toEqual(["A1", "A2", "A3", "B1"]);
  });

  it("removes only the named ids", () => {
    expect([...removeAll(["A1", "A2"], new Set(["A1", "A2", "B1"]))]).toEqual(["B1"]);
  });
});

describe("allSelected / someSelected", () => {
  it("distinguishes all from some", () => {
    const ids = ["A1", "A2", "A3"];
    expect(allSelected(ids, new Set(ids))).toBe(true);
    expect(allSelected(ids, new Set(["A1"]))).toBe(false);
    expect(someSelected(ids, new Set(["A1"]))).toBe(true);
    expect(someSelected(ids, new Set(["B1"]))).toBe(false);
  });

  it("reports an empty group as not all-selected", () => {
    // Otherwise an empty group renders a ticked box having selected nothing.
    expect(allSelected([], new Set())).toBe(false);
  });
});

describe("visibleActivityIds", () => {
  it("returns activity rows in screen order and no group ids", () => {
    expect(visibleActivityIds(rowsWith())).toEqual(["A1", "A2", "A3", "B1", "B2"]);
  });

  it("excludes activities hidden inside a collapsed group", () => {
    expect(visibleActivityIds(rowsWith(["g3"]))).toEqual(["B1", "B2"]);
  });
});
