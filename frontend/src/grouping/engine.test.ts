/**
 * Grouping engine tests - ported 1:1 from the deleted Python backend's
 * test_grouping_engine.py (decisions.md #12), not just the logic. Same
 * fixture, same six cases, same structural-navigation style (find by
 * groupedBy/label/parentId rather than predicting ids).
 */

import { describe, expect, test } from "vitest";
import { buildGroupTree } from "./engine";
import type { Activity, GroupNode, WbsNode } from "./types";

// Project -> Design -> Civil -> {Drainage, Structures}
const WBS_NODES: WbsNode[] = [
  { id: "W1", parentId: null, name: "Project", shortName: "PRJ" },
  { id: "W2", parentId: "W1", name: "Design", shortName: "DES" },
  { id: "W3", parentId: "W2", name: "Civil", shortName: "CIV" },
  { id: "W4", parentId: "W3", name: "Drainage", shortName: "DRN" },
  { id: "W5", parentId: "W3", name: "Structures", shortName: "STR" },
];

const ACTIVITIES: Activity[] = [
  {
    activityId: "A1000",
    activityName: "Drainage Detailed Design",
    wbsId: "W4",
    start: "2026-08-01",
    finish: "2026-09-14",
    codes: { Discipline: "Civil", Area: "Area 01", "Design Stage": "Stage 4" },
  },
  {
    activityId: "A1001",
    activityName: "Drainage Survey",
    wbsId: "W4",
    start: "2026-08-10",
    finish: "2026-09-20",
    codes: { Discipline: "Civil", Area: "Area 02", "Design Stage": "Stage 4" },
  },
  {
    activityId: "A2000",
    activityName: "Structures Detailed Design",
    wbsId: "W5",
    start: "2026-07-01",
    finish: "2026-08-05",
    codes: { Discipline: "Structural", Area: "Area 01", "Design Stage": "Stage 3" },
  },
];

function find(tree: GroupNode[], groupedBy: string, label: string, parentId: string | null = null): GroupNode {
  const matches = tree.filter((n) => n.groupedBy === groupedBy && n.label === label && n.parentId === parentId);
  expect(matches.length).toBe(1);
  return matches[0];
}

function idsAreShortAndUnique(tree: GroupNode[]) {
  const ids = tree.map((n) => n.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.every((i) => i.length <= 8)).toBe(true);
}

describe("grouping engine", () => {
  test("case 1: group by WBS only - View as WBS -> Activities", () => {
    const tree = buildGroupTree(ACTIVITIES, WBS_NODES, ["WBS"]);
    idsAreShortAndUnique(tree);

    const project = find(tree, "WBS", "Project", null);
    const design = find(tree, "WBS", "Design", project.id);
    const civil = find(tree, "WBS", "Civil", design.id);
    const drainage = find(tree, "WBS", "Drainage", civil.id);
    const structures = find(tree, "WBS", "Structures", civil.id);

    expect(new Set(civil.childIds)).toEqual(new Set([drainage.id, structures.id]));
    expect(new Set(drainage.childIds)).toEqual(new Set(["A1000", "A1001"]));
    expect(structures.childIds).toEqual(["A2000"]);
    expect(drainage.summaryStart).toBe("2026-08-01");
    expect(drainage.summaryFinish).toBe("2026-09-20");
  });

  test("case 2: WBS -> Discipline -> Area -> Activities", () => {
    const tree = buildGroupTree(ACTIVITIES, WBS_NODES, ["WBS", "Discipline", "Area"]);

    const project = find(tree, "WBS", "Project", null);
    const design = find(tree, "WBS", "Design", project.id);
    const civilWbs = find(tree, "WBS", "Civil", design.id);
    const drainage = find(tree, "WBS", "Drainage", civilWbs.id);

    const civilDiscipline = find(tree, "Discipline", "Civil", drainage.id);
    const area01 = find(tree, "Area", "Area 01", civilDiscipline.id);
    const area02 = find(tree, "Area", "Area 02", civilDiscipline.id);

    expect(area01.childIds).toEqual(["A1000"]);
    expect(area02.childIds).toEqual(["A1001"]);
  });

  test("case 3: reorder to Discipline -> Area -> WBS -> Activities", () => {
    const tree = buildGroupTree(ACTIVITIES, WBS_NODES, ["Discipline", "Area", "WBS"]);

    const civil = find(tree, "Discipline", "Civil", null);
    expect(civil.parentId).toBeNull(); // Discipline is now the top level, not WBS

    const area01 = find(tree, "Area", "Area 01", civil.id);
    const project = find(tree, "WBS", "Project", area01.id);
    const design = find(tree, "WBS", "Design", project.id);
    const civilWbs = find(tree, "WBS", "Civil", design.id);
    const drainage = find(tree, "WBS", "Drainage", civilWbs.id);

    // WBS now trails at the end, still walked as a full ancestor chain
    expect(drainage.childIds).toEqual(["A1000"]);
  });

  test("case 4: remove WBS entirely - Discipline -> Design Stage -> Activities", () => {
    const tree = buildGroupTree(ACTIVITIES, WBS_NODES, ["Discipline", "Design Stage"]);

    expect(tree.some((n) => n.groupedBy === "WBS")).toBe(false);

    const civil = find(tree, "Discipline", "Civil", null);
    const civilStage4 = find(tree, "Design Stage", "Stage 4", civil.id);
    expect(new Set(civilStage4.childIds)).toEqual(new Set(["A1000", "A1001"]));

    const structural = find(tree, "Discipline", "Structural", null);
    const structuralStage3 = find(tree, "Design Stage", "Stage 3", structural.id);
    expect(structuralStage3.childIds).toEqual(["A2000"]);
  });

  test("missing code value gets a '(No X)' bucket, not dropped", () => {
    const activities: Activity[] = [
      ...ACTIVITIES,
      {
        activityId: "A9999",
        activityName: "Uncoded activity",
        wbsId: "W5",
        start: "2026-06-01",
        finish: "2026-06-10",
        codes: {},
      },
    ];
    const tree = buildGroupTree(activities, WBS_NODES, ["Discipline"]);
    const noDiscipline = find(tree, "Discipline", "(No Discipline)", null);
    expect(noDiscipline.childIds).toEqual(["A9999"]);
  });

  test("Phase 6: group summaryBars roll up per bar role, not blended into one range", () => {
    // Mirrors what a comparison-loaded schedule's merged activities look
    // like (matcher.py): a matched activity's top-level start/finish is
    // its *current* dates, while a deleted-only activity's top-level
    // start/finish is its *baseline* dates - so summaryStart/summaryFinish
    // (still derived from that single top-level field, for the pinned
    // Start/Finish columns) mixes semantics across activities. summaryBars
    // is the fix: it rolls up each bar role separately from the bars list
    // itself, never touching the ambiguous top-level field.
    const comparisonActivities: Activity[] = [
      {
        // matched: top-level fields are its current dates
        activityId: "M1",
        activityName: "Matched activity",
        wbsId: "W4",
        start: "2026-03-01",
        finish: "2026-03-10",
        codes: {},
        bars: [
          { role: "baseline", start: "2026-01-01", finish: "2026-01-15" },
          { role: "current", start: "2026-03-01", finish: "2026-03-10" },
        ],
      },
      {
        // deleted-only: top-level fields are its baseline dates - there is no current side
        activityId: "D1",
        activityName: "Deleted-only activity",
        wbsId: "W4",
        start: "2025-11-01",
        finish: "2025-11-05",
        codes: {},
        bars: [{ role: "baseline", start: "2025-11-01", finish: "2025-11-05" }],
      },
    ];

    const tree = buildGroupTree(comparisonActivities, WBS_NODES, ["WBS"]);
    const drainage = find(tree, "WBS", "Drainage", find(tree, "WBS", "Civil", find(tree, "WBS", "Design", find(tree, "WBS", "Project", null).id).id).id);

    // Old behavior this replaces: a single blended range built from the
    // ambiguous top-level start/finish field would be
    // min("2026-03-01", "2025-11-01") .. max("2026-03-10", "2025-11-05")
    // = "2025-11-01" .. "2026-03-10" - mixing M1's current dates with
    // D1's baseline dates into one meaningless range with no role label.
    expect(drainage.summaryStart).toBe("2025-11-01");
    expect(drainage.summaryFinish).toBe("2026-03-10");

    // New behavior: summaryBars keeps baseline and current as two
    // separate, internally-consistent rollups instead.
    const byRole = Object.fromEntries(drainage.summaryBars.map((b) => [b.role, b]));
    expect(byRole.baseline).toEqual({ role: "baseline", start: "2025-11-01", finish: "2026-01-15" });
    expect(byRole.current).toEqual({ role: "current", start: "2026-03-01", finish: "2026-03-10" });
  });

  test("a nested code value expands into its own value chain, like WBS does", () => {
    // decisions.md #7: P6 code values can nest via parent_actv_code_id. The
    // code *type* is still one flat dimension; the values inside it nest.
    const nested: Activity[] = [
      {
        activityId: "N1",
        wbsId: "W4",
        start: "2026-01-01",
        finish: "2026-01-10",
        codes: { Discipline: "Culverts" },
        codePaths: { Discipline: ["Civil", "Drainage", "Culverts"] },
      },
    ];
    const tree = buildGroupTree(nested, WBS_NODES, ["Discipline"]);

    const civil = find(tree, "Discipline", "Civil", null);
    const drainage = find(tree, "Discipline", "Drainage", civil.id);
    const culverts = find(tree, "Discipline", "Culverts", drainage.id);
    expect(culverts.childIds).toEqual(["N1"]);
    // three tiers from one groupBy level, not a single flattened leaf group
    expect(tree.filter((n) => n.groupedBy === "Discipline")).toHaveLength(3);
  });

  test("same-named children under different parents stay separate groups", () => {
    // Keyed by the path rather than the value name: two parents can each
    // contain a "Phase 1", and merging them would be wrong.
    const activities: Activity[] = [
      { activityId: "A", wbsId: "W4", start: "2026-01-01", finish: "2026-01-05", codes: { Area: "Phase 1" }, codePaths: { Area: ["North", "Phase 1"] } },
      { activityId: "B", wbsId: "W4", start: "2026-01-06", finish: "2026-01-10", codes: { Area: "Phase 1" }, codePaths: { Area: ["South", "Phase 1"] } },
    ];
    const tree = buildGroupTree(activities, WBS_NODES, ["Area"]);

    const north = find(tree, "Area", "North", null);
    const south = find(tree, "Area", "South", null);
    expect(find(tree, "Area", "Phase 1", north.id).childIds).toEqual(["A"]);
    expect(find(tree, "Area", "Phase 1", south.id).childIds).toEqual(["B"]);
  });

  test("a flat code type is unaffected - one level, exactly as before", () => {
    // codePaths absent entirely for flat codes, so this is the pre-existing
    // path and must not have changed.
    const tree = buildGroupTree(ACTIVITIES, WBS_NODES, ["Discipline"]);
    const civil = find(tree, "Discipline", "Civil", null);
    expect(new Set(civil.childIds)).toEqual(new Set(["A1000", "A1001"]));
    expect(tree.filter((n) => n.groupedBy === "Discipline")).toHaveLength(2);
  });

  test("decisions.md #8: WBS ancestor walk stops on an unresolvable parent, not only on null", () => {
    const wbsWithExternalParent: WbsNode[] = [
      { id: "W1", parentId: "EPS-NOT-IN-FILE", name: "Project Root", shortName: "PRJ" },
      { id: "W2", parentId: "W1", name: "Sub", shortName: "SUB" },
    ];
    const activities: Activity[] = [
      { activityId: "B1", activityName: "Some activity", wbsId: "W2", start: "2026-01-01", finish: "2026-01-05", codes: {} },
    ];

    const tree = buildGroupTree(activities, wbsWithExternalParent, ["WBS"]);

    const root = find(tree, "WBS", "Project Root", null);
    const sub = find(tree, "WBS", "Sub", root.id);
    expect(sub.childIds).toEqual(["B1"]);
    // exactly 2 WBS levels were created - the walk did not try to follow "EPS-NOT-IN-FILE" any further
    expect(tree.filter((n) => n.groupedBy === "WBS").length).toBe(2);
  });
});

describe("an imported P6 baseline", () => {
  const figures = { start: "2026-07-01", finish: "2026-12-01", startVarianceDays: 0, finishVarianceDays: -5 };

  test("a WBS group carries its node's baseline figures", () => {
    const nodes = WBS_NODES.map((n) => (n.id === "W4" ? { ...n, baseline: figures } : n));
    const tree = buildGroupTree(ACTIVITIES, nodes, ["WBS"]);
    const drainage = tree.find((g) => g.label === "Drainage")!;
    const civil = tree.find((g) => g.label === "Civil")!;
    expect(drainage.baseline).toEqual(figures);
    expect(civil.baseline).toBeUndefined();
  });

  test("a group by anything else carries none", () => {
    const nodes = WBS_NODES.map((n) => ({ ...n, baseline: figures }));
    const tree = buildGroupTree(ACTIVITIES, nodes, ["Discipline"]);
    expect(tree.every((g) => g.baseline === undefined)).toBe(true);
  });
});
