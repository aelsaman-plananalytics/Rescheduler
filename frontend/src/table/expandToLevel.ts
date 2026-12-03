/**
 * "Expand to level N" (brief section 11) as a pure function over the group
 * tree: given the groups and a target level, return the collapsed-id set
 * that produces exactly that view.
 *
 * Expressed as a set of *collapsed* ids rather than an expand/collapse
 * action sequence, because that is what ScheduleTable's state already is -
 * so this composes with manual per-group toggling instead of fighting it.
 */

import type { GroupNode, WbsNode } from "../grouping/types";

/**
 * Expands a set of selected WBS ids to include every descendant.
 *
 * Needed because activities are assigned to *leaf* WBS nodes: filtering on a
 * branch node alone ("Civil") matches no activities at all, even though the
 * user plainly means everything under it. Lives here rather than in
 * filters.ts, which deliberately holds no WBS tree knowledge - it only asks
 * "is this activity's wbsId in the allowed list", and this decides what that
 * list should contain.
 */
export function withWbsDescendants(selectedIds: string[], wbsNodes: WbsNode[]): string[] {
  const childrenOf = new Map<string, string[]>();
  for (const node of wbsNodes) {
    if (!node.parentId) continue;
    const siblings = childrenOf.get(node.parentId) ?? [];
    siblings.push(node.id);
    childrenOf.set(node.parentId, siblings);
  }

  const out = new Set<string>();
  const stack = [...selectedIds];
  while (stack.length > 0) {
    const id = stack.pop()!;
    // Guards against a malformed cyclic parent chain rather than looping
    // forever - the same defensive stance the grouping engine's ancestor
    // walk takes (decisions.md #8).
    if (out.has(id)) continue;
    out.add(id);
    for (const child of childrenOf.get(id) ?? []) stack.push(child);
  }
  return Array.from(out);
}

/**
 * Level 1 means "show the top level of groups, collapsed" - i.e. depth-0
 * groups visible with their children hidden. Level 2 opens one more, and so
 * on. A group is collapsed when its own depth is at or beyond the target,
 * which is what makes level N show exactly N tiers of groups.
 *
 * Only groups with children are ever collapsed: collapsing a leaf group
 * would leave a caret that does nothing, and flattenTree treats a childless
 * group as having nothing to hide anyway.
 */
export function collapsedIdsForLevel(groups: GroupNode[], level: number): Set<string> {
  return new Set(
    groups.filter((g) => g.childIds.length > 0 && g.depth >= level - 1).map((g) => g.id)
  );
}

/** The distinct group depths present, so the UI can offer only levels that
 * exist rather than a fixed 1/2/3 that may be meaningless for a given
 * grouping (grouping by one flat code type has exactly one level; grouping
 * by WBS on a real file can have six or more). */
export function availableLevels(groups: GroupNode[]): number[] {
  const maxDepth = groups.reduce((max, g) => Math.max(max, g.depth), -1);
  if (maxDepth < 0) return [];
  return Array.from({ length: maxDepth + 1 }, (_, i) => i + 1);
}
