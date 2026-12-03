/**
 * Turns a GroupNode tree plus UI expand/collapse state into an ordered flat
 * row list for a virtualized table to render.
 *
 * Deliberately separate from the grouping engine (src/grouping/) - which
 * groups exist and how they nest is grouping logic; which ones are
 * currently expanded is UI state that has nothing to do with grouping.
 * Mixing the two here would be exactly the kind of rendering-aware
 * grouping code the project's core rule warns against, just relocated
 * into the table layer instead of avoided.
 */

import type { Activity, GroupNode } from "../grouping/types";
import type { GroupComparator } from "./sortKeys";

export interface GroupRow {
  kind: "group";
  node: GroupNode;
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
}

export interface ActivityRow {
  kind: "activity";
  activity: Activity;
  depth: number;
}

export type FlatRow = GroupRow | ActivityRow;

/**
 * Sort order for activity rows directly under a group - a rendering-adjacent
 * concern like collapse state, not grouping logic, so it lives here rather
 * than in the grouping engine or as a mutation of GroupNode.childIds.
 *
 * When provided, only the activity entries among a group's children are
 * reordered by the comparator; subgroup entries keep their original
 * relative order and render first (a stable, predictable convention -
 * "subgroups, then activities" - rather than attempting to interleave
 * sorted activities back into their original slots among subgroups). With
 * no comparator, behavior is unchanged from before sorting existed:
 * children render in exactly their original childIds order.
 *
 * `sortGroups` orders sibling groups too - at every level, roots included -
 * so a sort moves whole groups and not just the activities inside them
 * (see buildGroupComparator). It is only applied alongside sortActivities,
 * since a group's top activity is defined by that order. Without it, groups
 * keep the grouping engine's order (WBS sequence), as before. The sort is
 * stable, so groups that tie stay in that order.
 */
export function flattenTree(
  groups: GroupNode[],
  activities: Activity[],
  collapsedIds: Set<string>,
  sortActivities?: (a: Activity, b: Activity) => number,
  sortGroups?: GroupComparator
): FlatRow[] {
  const groupsById = new Map(groups.map((g) => [g.id, g]));
  const activitiesById = new Map(activities.map((a) => [a.activityId, a]));
  const roots = groups.filter((g) => g.parentId === null);

  // Each group's top activity: the one listed first anywhere in its subtree
  // under the activity sort. Worked out over the whole tree, collapsed or
  // not - a collapsed group still has to be put in the right place.
  const topCache = new Map<string, Activity | undefined>();
  function topOf(group: GroupNode): Activity | undefined {
    if (topCache.has(group.id)) return topCache.get(group.id);
    let best: Activity | undefined;
    for (const childId of group.childIds) {
      const childGroup = groupsById.get(childId);
      const candidate = childGroup ? topOf(childGroup) : activitiesById.get(childId);
      if (candidate && (!best || sortActivities!(candidate, best) < 0)) best = candidate;
    }
    topCache.set(group.id, best);
    return best;
  }

  function ordered(siblings: GroupNode[]): GroupNode[] {
    if (!sortActivities || !sortGroups || siblings.length < 2) return siblings;
    return siblings
      .map((node) => ({ node, top: topOf(node) }))
      .sort(sortGroups)
      .map((entry) => entry.node);
  }

  const rows: FlatRow[] = [];

  function visit(group: GroupNode, depth: number) {
    const collapsed = collapsedIds.has(group.id);
    rows.push({ kind: "group", node: group, depth, hasChildren: group.childIds.length > 0, collapsed });
    if (collapsed) return;

    if (!sortActivities) {
      for (const childId of group.childIds) {
        const childGroup = groupsById.get(childId);
        if (childGroup) {
          visit(childGroup, depth + 1);
          continue;
        }
        const activity = activitiesById.get(childId);
        if (activity) {
          rows.push({ kind: "activity", activity, depth: depth + 1 });
        }
      }
      return;
    }

    const childGroups: GroupNode[] = [];
    const childActivities: Activity[] = [];
    for (const childId of group.childIds) {
      const childGroup = groupsById.get(childId);
      if (childGroup) {
        childGroups.push(childGroup);
        continue;
      }
      const activity = activitiesById.get(childId);
      if (activity) childActivities.push(activity);
    }
    for (const childGroup of ordered(childGroups)) {
      visit(childGroup, depth + 1);
    }
    for (const activity of [...childActivities].sort(sortActivities)) {
      rows.push({ kind: "activity", activity, depth: depth + 1 });
    }
  }

  for (const root of ordered(roots)) {
    visit(root, 0);
  }

  return rows;
}
