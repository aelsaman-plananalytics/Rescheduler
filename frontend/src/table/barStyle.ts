/**
 * What colour a bar is, and what outline it carries.
 *
 * Extracted from ScheduleTable once the printed sheet became a second
 * renderer of the same bars. These rules encode real decisions - which of
 * several competing facts gets the fill, what happens when a manual colour
 * takes it over - and a printed Gantt that resolved them differently from the
 * screen would be worse than useless: it would be quietly, plausibly wrong.
 * One place, two renderers.
 */

import type { Activity } from "../grouping/types";

export const ROLE_COLORS: Record<string, string> = {
  baseline: "var(--gv-baseline)",
  current: "var(--gv-accent)",
  /** Added for Rescheduler: where a change has asked an activity to go,
   * before the programme has been run. Drawn hollow rather than filled, so
   * it reads as a request and not as a computed date - see GanttPane. */
  proposed: "var(--gv-accent)",
};

export const MILESTONE_COLOR = "var(--gv-milestone)";

/** Distinct from the Data Date marker's red so a deleted-activity bar is
 * never mistaken for that vertical line. */
export const STATUS_COLORS = { added: "var(--gv-success)", deleted: "var(--gv-danger)" } as const;

/** A milestone renders as a diamond, not a rectangular bar - detected by
 * zero duration (start === finish), the actual real-world signal, checked
 * *in addition to* the activityType label rather than instead of it: a
 * label typo or an untyped zero-duration activity should still get a
 * diamond, and this is more robust than trusting the label alone. */
export function isMilestoneBar(
  activityType: string | null | undefined,
  start: string | null,
  finish: string | null,
): boolean {
  if (start !== null && finish !== null && start === finish) return true;
  return !!activityType && activityType.includes("Milestone");
}

/** Baseline/current bars are coloured by role (grey/blue); an ordinary
 * milestone stays amber regardless of role. An added/deleted activity's bar is
 * coloured by that status instead, overriding either default - comparisonStatus
 * is the more important thing to see at a glance in a busy schedule, and each
 * status only ever has one bar anyway (added has no baseline side, deleted has
 * no current side), so no role or milestone distinction is lost by overriding
 * it. Group summary bars roll up many activities and have no single
 * comparisonStatus, so they always use the role colour. */
export function barColor(
  isGroup: boolean,
  isMilestone: boolean,
  comparisonStatus: Activity["comparisonStatus"],
  role: string,
): string {
  if (!isGroup && (comparisonStatus === "added" || comparisonStatus === "deleted")) {
    return STATUS_COLORS[comparisonStatus];
  }
  if (isMilestone) return MILESTONE_COLOR;
  return ROLE_COLORS[role] ?? ROLE_COLORS.current;
}

/**
 * Which outline a bar gets, and why there is a priority order.
 *
 * Fill is a contested channel. It normally carries role or comparison status,
 * and a manual colour deliberately takes it over - the user painted these
 * activities precisely so they would stand out. That would silently discard
 * the added/deleted signal, so when a colour has overridden the fill, the
 * comparison status moves to the outline instead of disappearing.
 *
 * Critical still wins the outline outright when both apply. It is the more
 * consequential fact (a slipped critical activity moves the project end date,
 * a renamed-or-new one does not), the comparison status is still in the bar's
 * tooltip and in the summary counts, and stacking two outlines on a 12px bar
 * reads as a smudge rather than as two facts.
 */
export function barOutline(
  isCriticalRow: boolean,
  overridden: boolean,
  comparisonStatus: Activity["comparisonStatus"],
): string | undefined {
  if (isCriticalRow) return "1.5px solid var(--gv-text-primary)";
  if (overridden && (comparisonStatus === "added" || comparisonStatus === "deleted")) {
    return `1.5px solid ${STATUS_COLORS[comparisonStatus]}`;
  }
  return undefined;
}
