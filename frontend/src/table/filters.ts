/**
 * Activity filters (brief section 16). Pure predicates over Activity - no
 * knowledge of WBS *structure*, Activity Code catalogs, or grouping; a WBS
 * or code filter here is just "does this activity's own field match", with
 * the caller deciding what the allowed values are.
 *
 * Filtering happens on the activity list *before* it reaches
 * buildGroupTree, not as a post-hoc "hide these rows" step on the rendered
 * tree - so summary bars and rollup dates recompute against only the
 * filtered activities for free (the grouping engine already computes them
 * purely from whichever activities it's given), and a group whose
 * activities are entirely filtered out simply never gets created, rather
 * than appearing empty with a stale or meaningless summary bar.
 */

import { isCritical, isIncomplete, statusOf } from "../activityStatus";
import type { Activity } from "../grouping/types";
import { instantMs } from "./dateScale";

export interface FilterConfig {
  /** Matches Activity ID or name, case-insensitive substring. */
  search?: string;
  incompleteOnly?: boolean;
  /** Complement of incompleteOnly - both exist because "show me what's
   * done" is a real question, not just the inverse of a filter someone
   * left on. */
  completeOnly?: boolean;
  notStartedOnly?: boolean;
  inProgressOnly?: boolean;
  criticalOnly?: boolean;
  /** Zero or negative float is critical; this is the deliberate opposite,
   * for reviewing where the slack actually is. */
  nonCriticalOnly?: boolean;
  milestonesOnly?: boolean;
  finishingWithinWeeksOf?: { referenceDate: string; weeks: number };
  /** Finish is before the reference date and the activity isn't complete -
   * P6's practical definition of overdue, and the reason this can't just
   * be a date range: it depends on status too. */
  overdueOf?: string;
  totalFloatUnderDays?: number;
  /** Inclusive ISO date bounds. Either end can be omitted for an open
   * range - a caller wanting "everything after March" shouldn't have to
   * invent a far-future upper bound. */
  startsBetween?: { from?: string; to?: string };
  finishesBetween?: { from?: string; to?: string };
  /** Activity must sit under one of these WBS ids. The caller resolves
   * descendants if it wants a whole branch - this module deliberately has
   * no WBS tree knowledge (architecture.md's separation rule). */
  wbsIds?: string[];
  /** { "Discipline": ["Civil", "MEP"] } - an activity passes when, for
   * every named code type, its value is one of the listed ones. Multiple
   * types AND together; values within a type OR. */
  codes?: Record<string, string[]>;
  /** Hand-picked activities: only these show. How a view holds a set no
   * combination of the other filters describes ("the key milestones, plus
   * anything called Summary") - the user ticks the rows and the ticks become
   * the filter. ANDs with the rest like everything else. */
  activityIds?: string[];
}

function matchesSearch(activity: Activity, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  return (
    activity.activityId.toLowerCase().includes(needle) ||
    (activity.activityName ?? "").toLowerCase().includes(needle)
  );
}

function isFinishingWithinWeeks(activity: Activity, referenceDate: string, weeks: number): boolean {
  if (!activity.finish) return false;
  const finishMs = instantMs(activity.finish);
  const refMs = instantMs(referenceDate);
  const horizonMs = refMs + weeks * 7 * 24 * 60 * 60 * 1000;
  return finishMs >= refMs && finishMs <= horizonMs;
}

/** Late *and* not finished. An activity that finished before the data date
 * is simply done, not overdue - which is why this is a status question as
 * well as a date one. */
function isOverdue(activity: Activity, referenceDate: string): boolean {
  if (!activity.finish) return false;
  if (!isIncomplete(activity)) return false;
  return instantMs(activity.finish) < instantMs(referenceDate);
}

function isTotalFloatUnder(activity: Activity, days: number): boolean {
  return activity.totalFloat != null && activity.totalFloat < days;
}

/** A missing date fails a bounded range rather than passing it: "starts in
 * March" is a claim about a known date, and an activity with no start date
 * cannot satisfy it. */
function isWithinRange(date: string | null | undefined, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  if (!date) return false;
  const day = date.slice(0, 10);
  if (from && day < from.slice(0, 10)) return false;
  if (to && day > to.slice(0, 10)) return false;
  return true;
}

/** P6's activity types that are milestones. */
const MILESTONE_TYPES = new Set(["TT_Mile", "TT_FinMile"]);

/**
 * A milestone the way P6 means it: by activity type.
 *
 * The type is what P6 filters on, so it decides whenever there is one. That
 * matters both ways: a task that happens to have no duration left is not a
 * milestone, and a milestone is one even while a constraint holds it at a
 * start and finish that differ by a shift boundary. The type arrives as P6's
 * own code (TT_Mile, TT_FinMile) from this app and as a word ("Start
 * Milestone") from the viewer this came from, so both are read.
 *
 * Only an activity with no type at all falls back to zero duration.
 */
function isMilestone(activity: Activity): boolean {
  const type = activity.activityType;
  if (type) return MILESTONE_TYPES.has(type) || type.includes("Milestone");
  return activity.start != null && activity.finish != null && activity.start === activity.finish;
}

function matchesCodes(activity: Activity, codes: Record<string, string[]>): boolean {
  for (const [type, allowed] of Object.entries(codes)) {
    if (allowed.length === 0) continue;
    const value = activity.codes?.[type];
    if (!value || !allowed.includes(value)) return false;
  }
  return true;
}

/** AND-combines whichever filter criteria are actually set - an unset
 * criterion imposes no constraint, rather than needing every filter to be
 * explicitly "off". */
export function applyFilters(activities: Activity[], config: FilterConfig): Activity[] {
  const picked = config.activityIds && config.activityIds.length > 0 ? new Set(config.activityIds) : null;
  return activities.filter((activity) => {
    if (picked && !picked.has(activity.activityId)) return false;
    if (config.search && !matchesSearch(activity, config.search)) return false;

    if (config.incompleteOnly && !isIncomplete(activity)) return false;
    if (config.completeOnly && isIncomplete(activity)) return false;
    if (config.notStartedOnly && statusOf(activity) !== "Not Started") return false;
    if (config.inProgressOnly && statusOf(activity) !== "In Progress") return false;

    if (config.criticalOnly && !isCritical(activity)) return false;
    if (config.nonCriticalOnly && isCritical(activity)) return false;

    if (config.milestonesOnly && !isMilestone(activity)) return false;

    if (config.finishingWithinWeeksOf) {
      const { referenceDate, weeks } = config.finishingWithinWeeksOf;
      if (!isFinishingWithinWeeks(activity, referenceDate, weeks)) return false;
    }
    if (config.overdueOf && !isOverdue(activity, config.overdueOf)) return false;

    if (config.totalFloatUnderDays != null && !isTotalFloatUnder(activity, config.totalFloatUnderDays)) return false;

    if (config.startsBetween && !isWithinRange(activity.start, config.startsBetween.from, config.startsBetween.to)) return false;
    if (config.finishesBetween && !isWithinRange(activity.finish, config.finishesBetween.from, config.finishesBetween.to)) return false;

    if (config.wbsIds && config.wbsIds.length > 0) {
      if (!activity.wbsId || !config.wbsIds.includes(activity.wbsId)) return false;
    }

    if (config.codes && !matchesCodes(activity, config.codes)) return false;

    return true;
  });
}
