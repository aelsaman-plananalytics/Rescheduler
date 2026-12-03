import { describe, expect, test } from "vitest";
import { buildComparator, type SortKey } from "./sortKeys";
import type { Activity } from "../grouping/types";

function act(activityId: string, overrides: Partial<Activity> = {}): Activity {
  return { activityId, ...overrides };
}

function sorted(activities: Activity[], keys: SortKey[]): string[] {
  const comparator = buildComparator(keys);
  return [...activities].sort(comparator).map((a) => a.activityId);
}

describe("buildComparator", () => {
  test("no keys returns undefined, preserving the grouping engine's own order", () => {
    // Distinct from "a comparator that sorts by nothing" - flattenTree
    // treats undefined as "leave childIds order alone".
    expect(buildComparator([])).toBeUndefined();
  });

  test("sorts by a single key ascending and descending", () => {
    const activities = [act("C", { start: "2026-03-01" }), act("A", { start: "2026-01-01" }), act("B", { start: "2026-02-01" })];
    expect(sorted(activities, [{ field: "Start date", direction: "asc" }])).toEqual(["A", "B", "C"]);
    expect(sorted(activities, [{ field: "Start date", direction: "desc" }])).toEqual(["C", "B", "A"]);
  });

  test("later keys break ties left by earlier ones", () => {
    // All share a start date, so the second key decides.
    const activities = [
      act("X", { start: "2026-01-01", totalFloat: 10 }),
      act("Y", { start: "2026-01-01", totalFloat: 2 }),
      act("Z", { start: "2026-01-01", totalFloat: 5 }),
    ];
    const keys: SortKey[] = [
      { field: "Start date", direction: "asc" },
      { field: "Total float", direction: "asc" },
    ];
    expect(sorted(activities, keys)).toEqual(["Y", "Z", "X"]);
  });

  test("an earlier key takes precedence over a later one", () => {
    const activities = [
      act("Late", { start: "2026-05-01", totalFloat: 0 }),
      act("Early", { start: "2026-01-01", totalFloat: 99 }),
    ];
    const keys: SortKey[] = [
      { field: "Start date", direction: "asc" },
      { field: "Total float", direction: "asc" },
    ];
    // Float would put "Late" first; start date is the higher priority key.
    expect(sorted(activities, keys)).toEqual(["Early", "Late"]);
  });

  test("each key carries its own direction", () => {
    const activities = [
      act("A", { start: "2026-01-01", totalFloat: 1 }),
      act("B", { start: "2026-01-01", totalFloat: 9 }),
    ];
    const keys: SortKey[] = [
      { field: "Start date", direction: "asc" },
      { field: "Total float", direction: "desc" },
    ];
    expect(sorted(activities, keys)).toEqual(["B", "A"]);
  });

  test("missing values sort last in ascending order, not as zero", () => {
    // An activity with no float is unknown, not zero-float - sorting it as
    // 0 would place it among the most critical activities.
    const activities = [act("HasFloat", { totalFloat: 5 }), act("NoFloat", {}), act("ZeroFloat", { totalFloat: 0 })];
    expect(sorted(activities, [{ field: "Total float", direction: "asc" }])).toEqual(["ZeroFloat", "HasFloat", "NoFloat"]);
  });

  test("missing values still sort last when the direction is reversed", () => {
    const activities = [act("HasFloat", { totalFloat: 5 }), act("NoFloat", {}), act("ZeroFloat", { totalFloat: 0 })];
    expect(sorted(activities, [{ field: "Total float", direction: "desc" }])).toEqual(["HasFloat", "ZeroFloat", "NoFloat"]);
  });

  test("fully tied activities fall back to Activity ID for a stable order", () => {
    const activities = [act("C", { start: "2026-01-01" }), act("A", { start: "2026-01-01" }), act("B", { start: "2026-01-01" })];
    expect(sorted(activities, [{ field: "Start date", direction: "asc" }])).toEqual(["A", "B", "C"]);
  });

  test("an unrecognized field is ignored rather than throwing", () => {
    const activities = [act("B", { start: "2026-02-01" }), act("A", { start: "2026-01-01" })];
    const keys = [{ field: "Nonexistent", direction: "asc" }, { field: "Start date", direction: "asc" }] as SortKey[];
    expect(sorted(activities, keys)).toEqual(["A", "B"]);
  });

  test("a key list of only unrecognized fields returns undefined", () => {
    expect(buildComparator([{ field: "Nonexistent", direction: "asc" }])).toBeUndefined();
  });
});
