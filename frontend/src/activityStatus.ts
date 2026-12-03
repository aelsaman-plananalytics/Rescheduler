/**
 * Derived activity facts - things the table and the detail panel need to
 * agree on. Kept here rather than in either consumer so neither imports the
 * other for domain logic.
 */

import type { Activity } from "./grouping/types";

/** Critical means zero or negative total float - an activity with no
 * slack, where any slip moves the project end date. Negative float (an
 * already-late activity) is critical too, hence <= rather than ===. */
export function isCritical(activity: Activity): boolean {
  return activity.totalFloat != null && activity.totalFloat <= 0;
}

/**
 * P6's own status_code wins when the export carries it (parser.py maps it
 * to activity.status) - it is the authoritative answer, and in particular
 * it is what distinguishes "started but not finished" (In Progress) from
 * the two endpoints. Percent complete alone cannot: a duration-based
 * activity part-way through can still report phys_complete_pct 0.
 *
 * The fallbacks only run when status_code is absent from the file:
 * actual dates first (an actual start with no actual finish *is* an
 * activity in progress, regardless of what any percent field says), then
 * percent complete, then nothing - "unknown" stays distinguishable from a
 * real "Not Started".
 */
export function statusOf(activity: Activity): string | null {
  if (activity.status) return activity.status;

  if (activity.actualStart && !activity.actualFinish) return "In Progress";
  if (activity.actualFinish) return "Complete";

  const pct = activity.percentComplete;
  if (pct == null) return null;
  if (pct <= 0) return "Not Started";
  if (pct >= 100) return "Complete";
  return "In Progress";
}

/** Incomplete means "not finished" - covers both Not Started and In
 * Progress. Used by the filter, so an in-progress activity is correctly
 * included rather than being treated as done. */
export function isIncomplete(activity: Activity): boolean {
  const status = statusOf(activity);
  if (status != null) return status !== "Complete";
  return activity.percentComplete == null || activity.percentComplete < 100;
}
