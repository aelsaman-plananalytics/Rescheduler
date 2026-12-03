/**
 * Which activities the user has picked, for bulk actions (today: colouring).
 *
 * Operates on the flat row list the table is already rendering, not on the
 * group tree, because every selection gesture a user makes is about what they
 * can see: shift-click means "everything between these two rows on screen",
 * and selecting a collapsed group means its activities even though none of
 * them are visible. Driving it from FlatRow keeps those two readings
 * consistent with what is actually drawn.
 *
 * Pure functions over a Set, kept out of the table component so the range and
 * group-descendant rules are testable without rendering a grid.
 */

import type { GroupNode } from "../grouping/types";
import type { FlatRow } from "./flattenTree";

export type Selection = ReadonlySet<string>;

export const EMPTY_SELECTION: Selection = new Set<string>();

/** Plain click: adds if absent, removes if present. Additive rather than
 * replace-the-selection, because the primary use is building up a set to
 * paint, and a click that silently discarded the previous 40 picks would be
 * the expensive mistake to make. */
export function toggle(activityId: string, selection: Selection): Selection {
  const next = new Set(selection);
  if (!next.delete(activityId)) next.add(activityId);
  return next;
}

/**
 * Shift-click: every activity row between the anchor and the target
 * inclusive, in the order currently on screen.
 *
 * Group rows inside the span are skipped rather than expanded - the visible
 * activities between the two clicks are what the user is pointing at, and a
 * collapsed group in the middle of the span contributes nothing, since none
 * of its activities are on screen to be "between" anything.
 *
 * Direction-agnostic: dragging upwards selects the same set as downwards.
 * Returns the selection unchanged if either endpoint is not a visible
 * activity row, which is what happens when the anchor's row has since been
 * filtered or collapsed away.
 */
export function selectRange(rows: FlatRow[], anchorId: string, targetId: string, selection: Selection): Selection {
  const indexOf = (id: string) =>
    rows.findIndex((row) => row.kind === "activity" && row.activity.activityId === id);
  const from = indexOf(anchorId);
  const to = indexOf(targetId);
  if (from === -1 || to === -1) return selection;

  const next = new Set(selection);
  for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
    const row = rows[i];
    if (row.kind === "activity") next.add(row.activity.activityId);
  }
  return next;
}

/**
 * Every activity under a group, at any depth.
 *
 * Walks the tree rather than the flat rows on purpose: this is the one
 * gesture where "what you see" is the wrong rule. Clicking the select box on
 * a collapsed group plainly means its whole subtree, and reading only visible
 * rows would silently select nothing.
 */
export function activityIdsUnderGroup(groupId: string, groups: GroupNode[]): string[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const found: string[] = [];
  const seen = new Set<string>();
  const stack = [groupId];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const group = byId.get(current);
    if (!group) continue;
    for (const childId of group.childIds) {
      // A childId is either another group or an activity id; anything not in
      // byId is an activity, matching how flattenTree resolves children.
      if (byId.has(childId)) stack.push(childId);
      else found.push(childId);
    }
  }
  return found;
}

export function addAll(activityIds: Iterable<string>, selection: Selection): Selection {
  const next = new Set(selection);
  for (const id of activityIds) next.add(id);
  return next;
}

export function removeAll(activityIds: Iterable<string>, selection: Selection): Selection {
  const next = new Set(selection);
  for (const id of activityIds) next.delete(id);
  return next;
}

/** True only when every one of the given activities is selected, so a group's
 * select box can distinguish "all" from "some" and offer the right action.
 * An empty group is not "all selected" - there is nothing to select, and
 * returning true would render a ticked box for an empty group. */
export function allSelected(activityIds: string[], selection: Selection): boolean {
  return activityIds.length > 0 && activityIds.every((id) => selection.has(id));
}

export function someSelected(activityIds: string[], selection: Selection): boolean {
  return activityIds.some((id) => selection.has(id));
}

/** Every activity row currently rendered - "select all", which respects the
 * active filters for free because filtering happens before the rows are
 * built (App applies filters ahead of buildGroupTree). */
export function visibleActivityIds(rows: FlatRow[]): string[] {
  return rows.flatMap((row) => (row.kind === "activity" ? [row.activity.activityId] : []));
}
