import { describe, expect, test } from "vitest";
import { flattenTree } from "./flattenTree";
import type { Activity, GroupNode } from "../grouping/types";

function group(overrides: Partial<GroupNode> & { id: string }): GroupNode {
  return {
    label: overrides.id,
    type: "group",
    groupedBy: "Test",
    parentId: null,
    depth: 0,
    childIds: [],
    expanded: true,
    summaryStart: null,
    summaryFinish: null,
    summaryBars: [],
    ...overrides,
  };
}

function activity(activityId: string): Activity {
  return { activityId };
}

// g1 (root) -> [g2, A-direct]   (mixed: a subgroup AND a direct activity child)
// g2 (under g1) -> [A1, A2]
// g4 (a second, sibling root) -> [A3]
const GROUPS: GroupNode[] = [
  group({ id: "g1", parentId: null, childIds: ["g2", "A-direct"] }),
  group({ id: "g2", parentId: "g1", childIds: ["A1", "A2"] }),
  group({ id: "g4", parentId: null, childIds: ["A3"] }),
];
const ACTIVITIES: Activity[] = [activity("A-direct"), activity("A1"), activity("A2"), activity("A3")];

describe("flattenTree", () => {
  test("fully expanded: parent before children, depth increases, multiple roots in order", () => {
    const rows = flattenTree(GROUPS, ACTIVITIES, new Set());

    expect(rows.map((r) => (r.kind === "group" ? r.node.id : r.activity.activityId))).toEqual([
      "g1", "g2", "A1", "A2", "A-direct", "g4", "A3",
    ]);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 2, 1, 0, 1]);
  });

  test("collapsing a group hides its descendants but keeps its own row", () => {
    const rows = flattenTree(GROUPS, ACTIVITIES, new Set(["g2"]));

    expect(rows.map((r) => (r.kind === "group" ? r.node.id : r.activity.activityId))).toEqual([
      "g1", "g2", "A-direct", "g4", "A3",
    ]);
    const g2Row = rows.find((r) => r.kind === "group" && r.node.id === "g2");
    expect(g2Row).toMatchObject({ collapsed: true, hasChildren: true });
  });

  test("collapsing a root hides everything under it, including nested subgroups", () => {
    const rows = flattenTree(GROUPS, ACTIVITIES, new Set(["g1"]));

    expect(rows.map((r) => (r.kind === "group" ? r.node.id : r.activity.activityId))).toEqual(["g1", "g4", "A3"]);
  });

  test("a group with no children reports hasChildren: false", () => {
    const rows = flattenTree(
      [group({ id: "empty", parentId: null, childIds: [] })],
      [],
      new Set()
    );
    expect(rows).toEqual([
      { kind: "group", node: expect.objectContaining({ id: "empty" }), depth: 0, hasChildren: false, collapsed: false },
    ]);
  });

  test("mixed children (a subgroup and a direct activity under the same group) both render, in childIds order", () => {
    const rows = flattenTree(GROUPS, ACTIVITIES, new Set());
    const g1Children = rows.slice(1, 5); // g2, A1, A2, A-direct
    expect(g1Children.map((r) => (r.kind === "group" ? r.node.id : r.activity.activityId))).toEqual([
      "g2", "A1", "A2", "A-direct",
    ]);
  });

  describe("sortActivities", () => {
    // A1 finishes later than A2, even though childIds lists A1 before A2 -
    // a real reordering, not one that happens to match the default order.
    const activitiesWithDates: Activity[] = [
      { activityId: "A-direct", start: "2026-01-10" },
      { activityId: "A1", start: "2026-03-01" },
      { activityId: "A2", start: "2026-01-05" },
      { activityId: "A3", start: "2026-02-01" },
    ];
    const byStartAscending = (a: Activity, b: Activity) => (a.start ?? "").localeCompare(b.start ?? "");

    test("reorders activity children within a group by the comparator", () => {
      const rows = flattenTree(GROUPS, activitiesWithDates, new Set(), byStartAscending);
      const g2Children = rows.filter((r) => r.depth === 2).map((r) => (r.kind === "activity" ? r.activity.activityId : r.node.id));
      // childIds order is [A1, A2]; sorted by start ascending, A2 (Jan 5) comes before A1 (Mar 1)
      expect(g2Children).toEqual(["A2", "A1"]);
    });

    test("subgroups still render before activities, even though the comparator only ranks activities", () => {
      const rows = flattenTree(GROUPS, activitiesWithDates, new Set(), byStartAscending);
      const g1Children = rows.slice(1, 5);
      // g2 (subgroup) first - its own children (A2, A1) sorted by start date - then
      // A-direct (g1's own direct activity child) last, after the subgroup
      expect(g1Children.map((r) => (r.kind === "group" ? r.node.id : r.activity.activityId))).toEqual([
        "g2", "A2", "A1", "A-direct",
      ]);
    });

    test("without a comparator, behavior is exactly the pre-sort default (childIds order, unsorted)", () => {
      const withoutComparator = flattenTree(GROUPS, activitiesWithDates, new Set());
      const withUndefinedComparator = flattenTree(GROUPS, activitiesWithDates, new Set(), undefined);
      expect(withoutComparator).toEqual(withUndefinedComparator);
      const g2Children = withoutComparator.filter((r) => r.depth === 2).map((r) => (r.kind === "activity" ? r.activity.activityId : r.node.id));
      expect(g2Children).toEqual(["A1", "A2"]); // original childIds order, not sorted by date
    });
  });
});
