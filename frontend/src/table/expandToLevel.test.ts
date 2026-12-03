import { describe, expect, test } from "vitest";
import { availableLevels, collapsedIdsForLevel, withWbsDescendants } from "./expandToLevel";
import { flattenTree } from "./flattenTree";
import type { Activity, GroupNode, WbsNode } from "../grouping/types";

function group(id: string, depth: number, childIds: string[], parentId: string | null): GroupNode {
  return {
    id,
    label: id,
    type: "group",
    groupedBy: "WBS",
    parentId,
    depth,
    childIds,
    expanded: true,
    summaryStart: null,
    summaryFinish: null,
    summaryBars: [],
  };
}

// g1 (d0) -> g2 (d1) -> g3 (d2) -> A1
const GROUPS: GroupNode[] = [
  group("g1", 0, ["g2"], null),
  group("g2", 1, ["g3"], "g1"),
  group("g3", 2, ["A1"], "g2"),
];
const ACTIVITIES: Activity[] = [{ activityId: "A1" }];

/** Verified through flattenTree rather than by asserting on the id set
 * alone - what matters is the view the user ends up with. */
function visibleRowIds(level: number): string[] {
  const collapsed = collapsedIdsForLevel(GROUPS, level);
  return flattenTree(GROUPS, ACTIVITIES, collapsed).map((r) =>
    r.kind === "group" ? r.node.id : r.activity.activityId
  );
}

describe("collapsedIdsForLevel", () => {
  test("level 1 shows only the top tier of groups", () => {
    expect(visibleRowIds(1)).toEqual(["g1"]);
  });

  test("level 2 opens one more tier", () => {
    expect(visibleRowIds(2)).toEqual(["g1", "g2"]);
  });

  test("level N shows N tiers of groups with their contents still collapsed", () => {
    // Consistent with levels 1 and 2 above: the Nth tier is visible but not
    // opened, so activities under it stay hidden until a deeper level (or
    // Expand all) is chosen. Deliberately not special-cased to reveal
    // activities at the deepest level - that would make the last step behave
    // differently from every step before it.
    expect(visibleRowIds(3)).toEqual(["g1", "g2", "g3"]);
  });

  test("a level beyond the tree's depth collapses nothing, same as expand all", () => {
    expect(collapsedIdsForLevel(GROUPS, 99).size).toBe(0);
    expect(visibleRowIds(99)).toEqual(["g1", "g2", "g3", "A1"]);
  });

  test("childless groups are never collapsed - a caret that does nothing is worse than none", () => {
    const leafOnly = [group("solo", 0, [], null)];
    expect(collapsedIdsForLevel(leafOnly, 1).size).toBe(0);
  });

  test("sibling branches at the same depth are treated alike", () => {
    const siblings: GroupNode[] = [
      group("root", 0, ["a", "b"], null),
      group("a", 1, ["A1"], "root"),
      group("b", 1, ["A2"], "root"),
    ];
    const collapsed = collapsedIdsForLevel(siblings, 2);
    expect(collapsed.has("a")).toBe(true);
    expect(collapsed.has("b")).toBe(true);
    expect(collapsed.has("root")).toBe(false);
  });
});

describe("withWbsDescendants", () => {
  // Project > Design > Civil > {Drainage, Structures}; MEP under Design.
  const WBS: WbsNode[] = [
    { id: "W1", parentId: null, name: "Project", shortName: "PRJ" },
    { id: "W2", parentId: "W1", name: "Design", shortName: "DES" },
    { id: "W3", parentId: "W2", name: "Civil", shortName: "CIV" },
    { id: "W4", parentId: "W3", name: "Drainage", shortName: "DRN" },
    { id: "W5", parentId: "W3", name: "Structures", shortName: "STR" },
    { id: "W6", parentId: "W2", name: "MEP", shortName: "MEP" },
  ];

  test("selecting a branch node includes its whole subtree", () => {
    // The real bug this fixes: activities sit on leaf nodes (W4/W5), so
    // filtering on "Civil" (W3) alone matched nothing at all.
    expect(withWbsDescendants(["W3"], WBS).sort()).toEqual(["W3", "W4", "W5"]);
  });

  test("selecting the root includes every node", () => {
    expect(withWbsDescendants(["W1"], WBS).sort()).toEqual(["W1", "W2", "W3", "W4", "W5", "W6"]);
  });

  test("a leaf selection is returned unchanged", () => {
    expect(withWbsDescendants(["W4"], WBS)).toEqual(["W4"]);
  });

  test("overlapping selections are de-duplicated, not repeated", () => {
    expect(withWbsDescendants(["W3", "W4"], WBS).sort()).toEqual(["W3", "W4", "W5"]);
  });

  test("a cyclic parent chain terminates instead of looping forever", () => {
    const cyclic: WbsNode[] = [
      { id: "A", parentId: "B", name: "A", shortName: "A" },
      { id: "B", parentId: "A", name: "B", shortName: "B" },
    ];
    expect(withWbsDescendants(["A"], cyclic).sort()).toEqual(["A", "B"]);
  });

  test("an empty selection stays empty", () => {
    expect(withWbsDescendants([], WBS)).toEqual([]);
  });
});

describe("availableLevels", () => {
  test("offers one level per depth actually present", () => {
    expect(availableLevels(GROUPS)).toEqual([1, 2, 3]);
  });

  test("a single flat grouping level offers exactly one", () => {
    expect(availableLevels([group("only", 0, ["A1"], null)])).toEqual([1]);
  });

  test("no groups means no levels to offer, rather than a default of three", () => {
    expect(availableLevels([])).toEqual([]);
  });
});
