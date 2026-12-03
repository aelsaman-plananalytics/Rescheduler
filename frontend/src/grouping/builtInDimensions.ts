/**
 * Grouping dimensions derived from fields the parser already produces,
 * rather than from a classification the file has to carry.
 *
 * Motivated by real files: a P6 XER export only contains Activity Codes if
 * the export was configured to include them, and several real schedules
 * (QE-H, MML) have none at all - so the group-by control offered WBS and
 * nothing else, even though the schedule plainly has structure worth
 * grouping by. These dimensions always work, because they come from
 * attributes every activity has.
 *
 * Deliberately a small set. Each one has to answer a question a planner
 * actually asks ("what's in progress?", "what's critical?", "which of these
 * are milestones?"). Fields like priority_type or duration_type are parsed
 * but not offered: in every real file sampled they hold one value for every
 * activity, so they would produce a single meaningless group.
 */

import { isCritical, statusOf } from "../activityStatus";
import type { Activity } from "./types";

/** Value for one activity under one built-in dimension, or null when the
 * underlying field is absent - null becomes the "(No ...)" bucket, exactly
 * as a missing activity code does. */
export const BUILT_IN_DIMENSIONS: Record<string, (activity: Activity) => string | null> = {
  "Activity Type": (a) => a.activityType ?? null,
  Status: (a) => statusOf(a),
  // Two named buckets rather than a raw float number: grouping by float
  // itself would make a group per distinct value, which is what the Float
  // *column* and the float filter are for.
  Criticality: (a) => (a.totalFloat == null ? null : isCritical(a) ? "Critical" : "Non-critical"),
};

export const BUILT_IN_DIMENSION_NAMES = Object.keys(BUILT_IN_DIMENSIONS);

/**
 * Which built-in dimensions are worth offering for a given activity set.
 *
 * A dimension that resolves to the same value for every activity produces
 * exactly one group, which tells the user nothing and clutters the list -
 * so it is only offered when it genuinely varies. This is why the set of
 * available dimensions differs between files rather than being fixed.
 */
export function usefulBuiltInDimensions(activities: Activity[]): string[] {
  return BUILT_IN_DIMENSION_NAMES.filter((name) => {
    const resolve = BUILT_IN_DIMENSIONS[name];
    const seen = new Set<string>();
    for (const activity of activities) {
      const value = resolve(activity);
      if (value != null) seen.add(value);
      // Two distinct values is enough to know it splits the set; no need to
      // walk 20,000 activities to find a third.
      if (seen.size > 1) return true;
    }
    return false;
  });
}
