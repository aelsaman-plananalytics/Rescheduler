/**
 * Prioritised multi-key activity sorting (brief section 10: "1. Start Date
 * Ascending, 2. Total Float Ascending, 3. Activity ID Ascending").
 *
 * Pure comparator construction - no UI, no grouping. Two comparators come
 * out of one key list: buildComparator orders activities within a group,
 * and buildGroupComparator orders sibling groups by the same keys, so that
 * sorting by Finish moves whole WBS (or code) groups as well as the
 * activities inside them. flattenTree applies both.
 */

import type { Activity, GroupNode } from "../grouping/types";

export type SortDirection = "asc" | "desc";

export interface SortKey {
  field: string;
  direction: SortDirection;
}

/** One entry per sortable field. Values are compared with < / > rather
 * than subtraction so the same code handles both strings (ISO dates, ids,
 * status labels) and numbers. */
const FIELD_VALUES: Record<string, (a: Activity) => string | number | null | undefined> = {
  "Start date": (a) => a.start,
  "Finish date": (a) => a.finish,
  "Activity ID": (a) => a.activityId,
  "Activity name": (a) => a.activityName,
  "Total float": (a) => a.totalFloat,
  "% complete": (a) => a.percentComplete,
  "Original duration": (a) => a.originalDuration,
  "Remaining duration": (a) => a.remainingDuration,
};

export const SORT_FIELDS = Object.keys(FIELD_VALUES);

function isMissing(value: string | number | null | undefined): boolean {
  return value == null || value === "";
}

/** Compares two present values only. Missing values are handled by the
 * caller, *outside* the direction flip - see compareByKey. */
function compareValues(a: string | number, b: string | number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Missing values always sort last, in both directions - deliberately not
 * treated as 0 or as an empty string. An activity with no total float is
 * "unknown", not "zero float"; sorting it as zero would place it among the
 * most critical activities in an ascending float sort, which is actively
 * misleading.
 *
 * The missing-value result is returned *before* the direction flip is
 * applied, not after: negating it along with everything else would send
 * unknowns to the top whenever the direction is reversed, which is the
 * opposite of the intent (caught by the direction-reversed test).
 */
function compareByKey(
  aValue: string | number | null | undefined,
  bValue: string | number | null | undefined,
  direction: SortDirection
): number {
  const aMissing = isMissing(aValue);
  const bMissing = isMissing(bValue);
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  const result = compareValues(aValue as string | number, bValue as string | number);
  return direction === "desc" ? -result : result;
}

/**
 * Returns undefined for an empty key list rather than a comparator that
 * always returns 0 - flattenTree treats "no comparator" as "keep the
 * grouping engine's original child order", which is a different (and
 * correct) behaviour from "sort by nothing".
 */
export function buildComparator(keys: SortKey[]): ((a: Activity, b: Activity) => number) | undefined {
  const usable = keys.filter((k) => FIELD_VALUES[k.field]);
  if (usable.length === 0) return undefined;

  return (a, b) => {
    for (const key of usable) {
      const getValue = FIELD_VALUES[key.field];
      const result = compareByKey(getValue(a), getValue(b), key.direction);
      if (result !== 0) return result;
    }
    // Every key tied - fall back to Activity ID so the order is stable and
    // reproducible rather than dependent on input order.
    return a.activityId.localeCompare(b.activityId);
  };
}

/**
 * What a sibling group is ranked on: the group itself, and its "top"
 * activity - the one that would be listed first anywhere in its subtree
 * under the activity sort (flattenTree works it out).
 */
export interface GroupSortInput {
  node: GroupNode;
  top: Activity | undefined;
}

export type GroupComparator = (a: GroupSortInput, b: GroupSortInput) => number;

/**
 * Fields a group row shows a rolled-up value for. A group is ranked on that
 * value rather than on any one activity, so the order matches what is on
 * screen: sorted by Finish, a group sits where its own Finish (its latest
 * activity finish) puts it.
 */
const GROUP_ROLLUPS: Record<string, (g: GroupNode) => string | null> = {
  "Start date": (g) => g.summaryStart,
  "Finish date": (g) => g.summaryFinish,
};

/**
 * Orders sibling groups by the same keys as the activities. A field the
 * group row has its own value for (Start, Finish) uses that rollup; any
 * other field uses the group's top activity, so e.g. sorted by Total float
 * the group holding the most critical activity comes first. Missing values
 * go last, as for activities. A full tie returns 0, and flattenTree's
 * stable sort then keeps the grouping engine's own order (WBS sequence).
 *
 * Undefined for an empty key list, matching buildComparator: no sort means
 * groups stay in WBS order.
 */
export function buildGroupComparator(keys: SortKey[]): GroupComparator | undefined {
  const usable = keys.filter((k) => FIELD_VALUES[k.field]);
  if (usable.length === 0) return undefined;

  return (a, b) => {
    for (const key of usable) {
      const rollup = GROUP_ROLLUPS[key.field];
      const getValue = FIELD_VALUES[key.field];
      const aValue = rollup ? rollup(a.node) : a.top ? getValue(a.top) : null;
      const bValue = rollup ? rollup(b.node) : b.top ? getValue(b.top) : null;
      const result = compareByKey(aValue, bValue, key.direction);
      if (result !== 0) return result;
    }
    return 0;
  };
}
