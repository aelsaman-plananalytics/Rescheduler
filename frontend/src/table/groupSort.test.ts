/**
 * Sorting moves whole groups, not just the activities inside them.
 *
 * Modelled on the case that was reported: under "Key Milestones" the WBS
 * sequence lists Stage vi between ii and iii, and sorting by Finish used to
 * leave it there - only the activities inside each stage were reordered.
 */
import { describe, expect, test } from "vitest";
import { buildGroupTree } from "../grouping/engine";
import type { Activity, WbsNode } from "../grouping/types";
import { flattenTree, type FlatRow } from "./flattenTree";
import { buildComparator, buildGroupComparator, type SortKey } from "./sortKeys";

const WBS: WbsNode[] = [
  { id: "ROOT", parentId: null, name: "CORK LUAS", shortName: "CL" },
  { id: "KM", parentId: "ROOT", name: "Key Milestones", shortName: "KM" },
  // WBS (P6 sequence) order: i, ii, vi, iii, iv, v
  { id: "S1", parentId: "KM", name: "Stage i", shortName: "S1" },
  { id: "S2", parentId: "KM", name: "Stage ii", shortName: "S2" },
  { id: "S6", parentId: "KM", name: "Stage vi", shortName: "S6" },
  { id: "S3", parentId: "KM", name: "Stage iii", shortName: "S3" },
  { id: "S4", parentId: "KM", name: "Stage iv", shortName: "S4" },
  { id: "S5", parentId: "KM", name: "Stage v", shortName: "S5" },
  { id: "EMPTY", parentId: "KM", name: "Stage with no dates", shortName: "SX" },
];

function act(activityId: string, wbsId: string, start: string | null, finish: string | null, totalFloat?: number): Activity {
  return { activityId, wbsId, start, finish, totalFloat, bars: [{ role: "current", start, finish }] };
}

const ACTIVITIES: Activity[] = [
  act("S1-a", "S1", "2027-01-25", "2027-02-18", 5),
  act("S1-b", "S1", "2027-03-01", "2027-04-20", 0),
  act("S2-a", "S2", "2027-06-24", "2028-07-14", 3),
  act("S6-a", "S6", "2031-03-10", "2032-05-06", 40),
  act("S3-a", "S3", "2028-07-12", "2028-11-17", -2),
  act("S4-a", "S4", "2030-05-09", "2030-05-09", 10),
  act("S5-a", "S5", "2030-07-12", "2031-03-10", 1),
  act("SX-a", "EMPTY", null, null),
];

const GROUPS = buildGroupTree(ACTIVITIES, WBS, ["WBS"]);

function rowsFor(keys: SortKey[], collapsed: string[] = []): FlatRow[] {
  return flattenTree(GROUPS, ACTIVITIES, new Set(collapsed), buildComparator(keys), buildGroupComparator(keys));
}

/** Labels of the groups directly under Key Milestones, in display order. */
function stagesUnderKeyMilestones(rows: FlatRow[]): string[] {
  const km = rows.findIndex((r) => r.kind === "group" && r.node.label === "Key Milestones");
  const depth = rows[km].depth;
  const out: string[] = [];
  for (let i = km + 1; i < rows.length && rows[i].depth > depth; i++) {
    const r = rows[i];
    if (r.kind === "group" && r.depth === depth + 1) out.push(r.node.label);
  }
  return out;
}

describe("sorting moves groups as well as activities", () => {
  test("no sort: groups stay in WBS sequence", () => {
    const rows = flattenTree(GROUPS, ACTIVITIES, new Set(), undefined, undefined);
    expect(stagesUnderKeyMilestones(rows)).toEqual([
      "Stage i", "Stage ii", "Stage vi", "Stage iii", "Stage iv", "Stage v", "Stage with no dates",
    ]);
  });

  test("Finish ascending orders the stages by their own (rolled-up) finish", () => {
    expect(stagesUnderKeyMilestones(rowsFor([{ field: "Finish date", direction: "asc" }]))).toEqual([
      "Stage i", "Stage ii", "Stage iii", "Stage iv", "Stage v", "Stage vi", "Stage with no dates",
    ]);
  });

  test("Finish descending reverses them, and a group with no dates still goes last", () => {
    expect(stagesUnderKeyMilestones(rowsFor([{ field: "Finish date", direction: "desc" }]))).toEqual([
      "Stage vi", "Stage v", "Stage iv", "Stage iii", "Stage ii", "Stage i", "Stage with no dates",
    ]);
  });

  test("Start ascending uses each group's earliest start", () => {
    expect(stagesUnderKeyMilestones(rowsFor([{ field: "Start date", direction: "asc" }]))).toEqual([
      "Stage i", "Stage ii", "Stage iii", "Stage iv", "Stage v", "Stage vi", "Stage with no dates",
    ]);
  });

  test("a field the group row has no value for ranks the group by its top activity", () => {
    // Total float ascending: Stage iii holds the most critical activity (-2d), Stage i a 0d one.
    expect(stagesUnderKeyMilestones(rowsFor([{ field: "Total float", direction: "asc" }]))).toEqual([
      "Stage iii", "Stage i", "Stage v", "Stage ii", "Stage iv", "Stage vi", "Stage with no dates",
    ]);
  });

  test("activities inside each group are still sorted", () => {
    const rows = rowsFor([{ field: "Finish date", direction: "desc" }]);
    const s1 = rows.findIndex((r) => r.kind === "group" && r.node.label === "Stage i");
    const inside = rows.slice(s1 + 1, s1 + 3).map((r) => (r.kind === "activity" ? r.activity.activityId : r.node.id));
    expect(inside).toEqual(["S1-b", "S1-a"]);
  });

  test("a collapsed group is still put in its sorted place", () => {
    const sixId = GROUPS.find((g) => g.label === "Stage vi")!.id;
    expect(stagesUnderKeyMilestones(rowsFor([{ field: "Finish date", direction: "asc" }], [sixId]))).toEqual([
      "Stage i", "Stage ii", "Stage iii", "Stage iv", "Stage v", "Stage vi", "Stage with no dates",
    ]);
  });

  test("groups that tie keep their WBS order (stable)", () => {
    const tied: Activity[] = [act("X1", "S6", "2027-01-01", "2027-06-01"), act("X2", "S3", "2027-01-01", "2027-06-01")];
    const groups = buildGroupTree(tied, WBS, ["WBS"]);
    const keys: SortKey[] = [{ field: "Finish date", direction: "asc" }];
    const rows = flattenTree(groups, tied, new Set(), buildComparator(keys), buildGroupComparator(keys));
    expect(stagesUnderKeyMilestones(rows)).toEqual(["Stage vi", "Stage iii"]);
  });

  test("nested levels are ordered too, not just one level", () => {
    // Two top-level branches: the one finishing first should come first.
    const wbs: WbsNode[] = [
      { id: "A", parentId: null, name: "Late branch", shortName: "A" },
      { id: "B", parentId: null, name: "Early branch", shortName: "B" },
      { id: "A1", parentId: "A", name: "A late leaf", shortName: "A1" },
      { id: "A2", parentId: "A", name: "A early leaf", shortName: "A2" },
    ];
    const acts = [act("a1", "A1", "2029-01-01", "2029-12-01"), act("a2", "A2", "2028-01-01", "2028-02-01"), act("b", "B", "2027-01-01", "2027-02-01")];
    const groups = buildGroupTree(acts, wbs, ["WBS"]);
    const keys: SortKey[] = [{ field: "Finish date", direction: "asc" }];
    const rows = flattenTree(groups, acts, new Set(), buildComparator(keys), buildGroupComparator(keys));
    expect(rows.map((r) => (r.kind === "group" ? r.node.label : r.activity.activityId))).toEqual([
      "Early branch", "b", "Late branch", "A early leaf", "a2", "A late leaf", "a1",
    ]);
  });

  test("buildGroupComparator returns undefined with no usable keys", () => {
    expect(buildGroupComparator([])).toBeUndefined();
    expect(buildGroupComparator([{ field: "Not a field", direction: "asc" }])).toBeUndefined();
  });
});
