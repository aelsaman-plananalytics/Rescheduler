/**
 * The programme as it stands after a change.
 *
 * The import gives the baseline and a move gives only a diff, so neither on
 * its own is what the user is looking at. Showing the baseline while an
 * impact panel describes a change is the same class of mistake as colouring a
 * broken schedule green: every number on screen is correct, and together they
 * say something false.
 *
 * A move is always applied to the baseline on the server, never on top of the
 * previous one, so this composes exactly one change - never a stack of them.
 */

import type { Activity, Diff } from "./types";

export function rescheduled(baseline: Activity[], diff: Diff | null): Activity[] {
  if (!diff || diff.changes.length === 0) return baseline;

  const changes = new Map(diff.changes.map((c) => [c.task_id, c]));
  return baseline.map((activity) => {
    const change = changes.get(activity.task_id);
    if (!change) return activity;
    return {
      ...activity,
      early_start: change.early_start_after,
      early_finish: change.early_finish_after,
      total_float: change.total_float_after,
      is_critical: change.critical_after,
    };
  });
}
