import { describe, expect, test } from "vitest";
import { computeRelationshipLines, visibleLines } from "./relationshipLines";
import type { FlatRow } from "./flattenTree";
import type { Activity, GroupNode, Relationship } from "../grouping/types";

// 10-day domain, 1000px wide -> 100px per day, so expected x values are
// readable by hand rather than needing arithmetic to check.
const DOMAIN = { minMs: new Date("2026-01-01").getTime(), maxMs: new Date("2026-01-11").getTime() };
const WIDTH = 1000;
const ROW_HEIGHT = 34;

function activityRow(
  activityId: string,
  start: string,
  finish: string,
  successors: Relationship[] = []
): FlatRow {
  const activity: Activity = { activityId, start, finish, successors };
  return { kind: "activity", activity, depth: 1 };
}

function groupRow(id: string): FlatRow {
  const node: GroupNode = {
    id,
    label: id,
    type: "group",
    groupedBy: "WBS",
    parentId: null,
    depth: 0,
    childIds: [],
    expanded: true,
    summaryStart: null,
    summaryFinish: null,
    summaryBars: [],
  };
  return { kind: "group", node, depth: 0, hasChildren: true, collapsed: false };
}

describe("computeRelationshipLines", () => {
  test("FS connects predecessor finish to successor start, at both rows' vertical centres", () => {
    const rows = [
      activityRow("A", "2026-01-01", "2026-01-03", [{ activityId: "B", type: "FS" }]),
      activityRow("B", "2026-01-05", "2026-01-08"),
    ];
    const [line] = computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT);

    expect(line.x1).toBe(200); // A finish, day 2
    expect(line.x2).toBe(400); // B start, day 4
    expect(line.y1).toBe(17); // row 0 centre
    expect(line.y2).toBe(51); // row 1 centre
  });

  test("SS connects start to start, FF finish to finish, SF start to finish", () => {
    const cases: Array<[string, number, number]> = [
      ["SS", 0, 400],
      ["FF", 200, 700],
      ["SF", 0, 700],
    ];
    for (const [type, expectedX1, expectedX2] of cases) {
      const rows = [
        activityRow("A", "2026-01-01", "2026-01-03", [{ activityId: "B", type }]),
        activityRow("B", "2026-01-05", "2026-01-08"),
      ];
      const [line] = computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT);
      expect([type, line.x1, line.x2]).toEqual([type, expectedX1, expectedX2]);
    }
  });

  test("an unrecognized type falls back to FS rather than being dropped", () => {
    // "Unknown" still represents a real dependency (relationships.py keeps
    // it); silently not drawing it would hide real logic.
    const rows = [
      activityRow("A", "2026-01-01", "2026-01-03", [{ activityId: "B", type: "Unknown" }]),
      activityRow("B", "2026-01-05", "2026-01-08"),
    ];
    const [line] = computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT);
    expect([line.x1, line.x2]).toEqual([200, 400]);
  });

  test("a relationship whose other end is not in rows produces no line", () => {
    // Covers collapsed groups, filtered-out activities, and cross-project
    // ends at once - all present as "the row simply isn't there".
    const rows = [activityRow("A", "2026-01-01", "2026-01-03", [{ activityId: "MISSING", type: "FS" }])];
    expect(computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT)).toEqual([]);
  });

  test("each relationship is drawn once, not twice, despite being stored on both ends", () => {
    // relationships.py records the same relationship as A's successor and
    // B's predecessor; walking both lists would double every line.
    const rows = [
      activityRow("A", "2026-01-01", "2026-01-03", [{ activityId: "B", type: "FS" }]),
      activityRow("B", "2026-01-05", "2026-01-08"),
    ];
    rows[1].kind === "activity" &&
      (rows[1].activity.predecessors = [{ activityId: "A", type: "FS" }]);

    expect(computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT)).toHaveLength(1);
  });

  test("group rows are skipped and do not shift the row indices used for y positions", () => {
    const rows = [
      groupRow("g1"),
      activityRow("A", "2026-01-01", "2026-01-03", [{ activityId: "B", type: "FS" }]),
      activityRow("B", "2026-01-05", "2026-01-08"),
    ];
    const [line] = computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT);
    expect(line.y1).toBe(51); // row index 1
    expect(line.y2).toBe(85); // row index 2
  });

  test("an activity with no successors contributes nothing", () => {
    const rows = [activityRow("A", "2026-01-01", "2026-01-03")];
    expect(computeRelationshipLines(rows, DOMAIN, WIDTH, ROW_HEIGHT)).toEqual([]);
  });
});

describe("visibleLines", () => {
  const lines = [
    { fromActivityId: "A", toActivityId: "B", type: "FS", x1: 0, y1: 10, x2: 10, y2: 40 },
    { fromActivityId: "C", toActivityId: "D", type: "FS", x1: 0, y1: 5000, x2: 10, y2: 5030 },
  ];

  test("keeps lines in the visible band and drops far-off ones", () => {
    const kept = visibleLines(lines, 0, 600, 0);
    expect(kept.map((l) => l.fromActivityId)).toEqual(["A"]);
  });

  test("keeps a line with only one endpoint in view, so partial connections still render", () => {
    const spanning = [{ fromActivityId: "X", toActivityId: "Y", type: "FS", x1: 0, y1: 100, x2: 10, y2: 9000 }];
    expect(visibleLines(spanning, 0, 600, 0)).toHaveLength(1);
  });
});
