import { describe, expect, it } from "vitest";
import { BUILT_IN_DIMENSIONS, usefulBuiltInDimensions } from "./builtInDimensions";
import { buildGroupTree } from "./engine";
import type { Activity, WbsNode } from "./types";

const WBS: WbsNode[] = [{ id: "w1", parentId: null, name: "Project", shortName: "PRJ" }];

function activity(overrides: Partial<Activity> & { activityId: string }): Activity {
  return { wbsId: "w1", ...overrides };
}

/** Shaped after the real QE-H export that prompted this: 3 task types,
 * 3 statuses, a mix of float, and no activity codes whatsoever. */
const NO_CODE_FILE: Activity[] = [
  activity({ activityId: "A", activityType: "Task", status: "Not Started", totalFloat: 12 }),
  activity({ activityId: "B", activityType: "Task", status: "In Progress", totalFloat: 0 }),
  activity({ activityId: "C", activityType: "Start Milestone", status: "Complete", totalFloat: -3 }),
  activity({ activityId: "D", activityType: "Finish Milestone", status: "Not Started", totalFloat: 40 }),
];

describe("BUILT_IN_DIMENSIONS", () => {
  it("reads Activity Type straight off the field", () => {
    expect(NO_CODE_FILE.map(BUILT_IN_DIMENSIONS["Activity Type"])).toEqual([
      "Task",
      "Task",
      "Start Milestone",
      "Finish Milestone",
    ]);
  });

  it("reports Status via statusOf, so In Progress survives a 0% duration-based activity", () => {
    const zeroPctInProgress = activity({ activityId: "X", status: "In Progress", percentComplete: 0 });
    expect(BUILT_IN_DIMENSIONS.Status(zeroPctInProgress)).toBe("In Progress");
  });

  it("buckets Criticality by sign of float, counting negative float as critical", () => {
    expect(NO_CODE_FILE.map(BUILT_IN_DIMENSIONS.Criticality)).toEqual([
      "Non-critical",
      "Critical",
      "Critical",
      "Non-critical",
    ]);
  });

  it("returns null rather than a guess when the underlying field is absent", () => {
    const bare = activity({ activityId: "Y" });
    expect(BUILT_IN_DIMENSIONS["Activity Type"](bare)).toBeNull();
    expect(BUILT_IN_DIMENSIONS.Status(bare)).toBeNull();
    expect(BUILT_IN_DIMENSIONS.Criticality(bare)).toBeNull();
  });
});

describe("usefulBuiltInDimensions", () => {
  it("offers all three on a file where each one varies", () => {
    expect(usefulBuiltInDimensions(NO_CODE_FILE)).toEqual(["Activity Type", "Status", "Criticality"]);
  });

  it("withholds a dimension that would produce a single group", () => {
    // Every activity is a Not Started Task, so only float splits the set.
    const uniform = [
      activity({ activityId: "A", activityType: "Task", status: "Not Started", totalFloat: 0 }),
      activity({ activityId: "B", activityType: "Task", status: "Not Started", totalFloat: 9 }),
    ];
    expect(usefulBuiltInDimensions(uniform)).toEqual(["Criticality"]);
  });

  it("withholds everything when the file carries none of the fields", () => {
    expect(usefulBuiltInDimensions([activity({ activityId: "A" }), activity({ activityId: "B" })])).toEqual([]);
  });

  it("does not count a null as a distinct value that makes a dimension useful", () => {
    // One activity has a type, the other does not. That is one real value
    // plus an absence, which would group as "Task" and "(No Activity Type)" -
    // technically two groups, but the dimension is not classifying anything.
    const partial = [
      activity({ activityId: "A", activityType: "Task" }),
      activity({ activityId: "B", activityType: null }),
    ];
    expect(usefulBuiltInDimensions(partial)).toEqual([]);
  });
});

describe("buildGroupTree with built-in dimensions", () => {
  it("groups by a built-in dimension when told the level is one", () => {
    const tree = buildGroupTree(NO_CODE_FILE, WBS, ["Status"], ["Status"]);
    expect(tree.map((g) => [g.label, g.groupedBy, g.childIds])).toEqual([
      ["Not Started", "Status", ["A", "D"]],
      ["In Progress", "Status", ["B"]],
      ["Complete", "Status", ["C"]],
    ]);
  });

  it("combines a built-in with WBS in either order", () => {
    const wbs: WbsNode[] = [
      { id: "w1", parentId: null, name: "Project", shortName: "PRJ" },
      { id: "w2", parentId: "w1", name: "Enabling", shortName: "EN" },
    ];
    const activities = [
      activity({ activityId: "A", wbsId: "w2", totalFloat: 0 }),
      activity({ activityId: "B", wbsId: "w2", totalFloat: 5 }),
    ];

    const wbsFirst = buildGroupTree(activities, wbs, ["WBS", "Criticality"], ["Criticality"]);
    expect(wbsFirst.map((g) => [g.depth, g.label])).toEqual([
      [0, "Project"],
      [1, "Enabling"],
      [2, "Critical"],
      [2, "Non-critical"],
    ]);

    const criticalityFirst = buildGroupTree(activities, wbs, ["Criticality", "WBS"], ["Criticality"]);
    expect(criticalityFirst.map((g) => [g.depth, g.label])).toEqual([
      [0, "Critical"],
      [1, "Project"],
      [2, "Enabling"],
      [0, "Non-critical"],
      [1, "Project"],
      [2, "Enabling"],
    ]);
  });

  it("buckets a missing value as (No ...) rather than dropping the activity", () => {
    const activities = [
      activity({ activityId: "A", activityType: "Task" }),
      activity({ activityId: "B", activityType: null }),
    ];
    const tree = buildGroupTree(activities, WBS, ["Activity Type"], ["Activity Type"]);
    expect(tree.map((g) => [g.label, g.childIds])).toEqual([
      ["Task", ["A"]],
      ["(No Activity Type)", ["B"]],
    ]);
  });

  it("treats the level as an activity code type when not named as a built-in", () => {
    // The collision case: a file whose own code type is called "Status".
    // The file's data has to win, and it does, because the caller decides.
    const activities = [
      activity({ activityId: "A", status: "In Progress", codes: { Status: "For Approval" } }),
      activity({ activityId: "B", status: "Complete", codes: { Status: "Issued" } }),
    ];

    const asCodeType = buildGroupTree(activities, WBS, ["Status"], []);
    expect(asCodeType.map((g) => g.label)).toEqual(["For Approval", "Issued"]);

    const asBuiltIn = buildGroupTree(activities, WBS, ["Status"], ["Status"]);
    expect(asBuiltIn.map((g) => g.label)).toEqual(["In Progress", "Complete"]);
  });

  it("ignores a caller-supplied name that is not actually a built-in", () => {
    // Guards against a stale saved view naming a dimension that no longer
    // exists: it must fall through to the code-type path, not throw.
    const activities = [activity({ activityId: "A", codes: { Discipline: "Civil" } })];
    const tree = buildGroupTree(activities, WBS, ["Discipline"], ["Discipline"]);
    expect(tree.map((g) => g.label)).toEqual(["Civil"]);
  });
});
