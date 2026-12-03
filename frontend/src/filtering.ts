/**
 * Narrowing the activity grid.
 *
 * Pure predicates, no UI. Kept apart from the panel so the rules can be
 * tested without rendering anything, and so the count of what is active is
 * derived from the same place that applies them.
 */

import type { Activity } from "./types";

export interface Filters {
  query: string;
  status: "" | "notStarted" | "inProgress" | "complete" | "incomplete";
  criticality: "" | "critical" | "nonCritical" | "negative";
  milestonesOnly: boolean;
  wbsIds: string[];
}

export const NO_FILTERS: Filters = {
  query: "",
  status: "incomplete",
  criticality: "",
  milestonesOnly: false,
  wbsIds: [],
};

/** Everything cleared, including the default that hides finished work. */
export const CLEARED: Filters = { ...NO_FILTERS, status: "" };

const MILESTONES = ["TT_Mile", "TT_FinMile"];

export function activeCount(filters: Filters): number {
  return (
    (filters.query.trim() ? 1 : 0) +
    (filters.status ? 1 : 0) +
    (filters.criticality ? 1 : 0) +
    (filters.milestonesOnly ? 1 : 0) +
    (filters.wbsIds.length > 0 ? 1 : 0)
  );
}

function matchesStatus(a: Activity, status: Filters["status"]): boolean {
  switch (status) {
    case "notStarted":
      return a.status === "TK_NotStart";
    case "inProgress":
      return a.status === "TK_Active";
    case "complete":
      return a.status === "TK_Complete";
    case "incomplete":
      return a.status !== "TK_Complete";
    default:
      return true;
  }
}

function matchesCriticality(a: Activity, how: Filters["criticality"]): boolean {
  switch (how) {
    case "critical":
      return a.is_critical;
    case "nonCritical":
      return !a.is_critical;
    case "negative":
      // Its own choice, not a shade of critical: negative float is the thing
      // a planner goes looking for, and on a programme where critical means
      // float at or below zero it would otherwise be buried among hundreds of
      // activities sitting exactly on zero.
      return a.total_float !== null && a.total_float < 0;
    default:
      return true;
  }
}

export function applyFilters(rows: Activity[], filters: Filters): Activity[] {
  const needle = filters.query.trim().toLowerCase();
  const wbs = new Set(filters.wbsIds);

  return rows.filter((a) => {
    if (!matchesStatus(a, filters.status)) return false;
    if (!matchesCriticality(a, filters.criticality)) return false;
    if (filters.milestonesOnly && !MILESTONES.includes(a.task_type)) return false;
    if (wbs.size > 0 && !(a.wbs_id && wbs.has(a.wbs_id))) return false;
    if (!needle) return true;
    return (
      a.task_code.toLowerCase().includes(needle) ||
      a.task_name.toLowerCase().includes(needle)
    );
  });
}
