/**
 * Grouping engine: pure function, no UI, no rendering.
 *
 * (activities, wbsNodes, groupBy) -> flat array of GroupNode, with activity
 * IDs as leaves under the deepest group on each activity's path.
 *
 * Ported 1:1 from the original Python backend engine (decisions.md #12 -
 * moved to the frontend after benchmarking showed the backend round-trip
 * was not fast enough for the interactive regroup/reorder path). The Python
 * implementation was deleted, not kept alongside this one - one
 * implementation of the hard part, relocated, not duplicated.
 *
 * "WBS" as a groupBy item is not a single flat level: it expands into that
 * activity's full WBS ancestor chain (root to its assigned WBS node), so
 * grouping by WBS alone can produce as many nested levels as the real tree
 * has, and reordering WBS relative to Activity Code levels moves that whole
 * chain, not just one level. An Activity Code type name is always exactly
 * one flat level, since Activity Codes are tags, not a tree.
 */

import { BUILT_IN_DIMENSIONS } from "./builtInDimensions";
import type { Activity, BarSpec, GroupNode, WbsNode } from "./types";

const WBS_KEY = "WBS";

/** Every activity is guaranteed at least a "current" bar in practice
 * (parser.py and demoData.ts both always set one) - this fallback only
 * matters for callers (tests, older fixtures) that construct an Activity
 * with just start/finish and no bars list, so summaryBars stays the single
 * source of truth for group rollups rather than a second parallel path
 * that only some activities feed. */
function activityBars(activity: Activity): BarSpec[] {
  if (activity.bars && activity.bars.length > 0) return activity.bars;
  return [{ role: "current", start: activity.start ?? null, finish: activity.finish ?? null }];
}

type PathEntry = [groupedBy: string, key: string, label: string];

/**
 * Root-to-leaf order. Stops once a parentId does not resolve to a node in
 * wbsById - not strictly when parentId is null. Real P6 data can have a
 * project-level WBS root whose own parent_wbs_id points to the EPS
 * (Enterprise Project Structure) level, which PROJWBS never exports
 * (decisions.md #8). That parent is absent from wbsById, so the walk
 * correctly treats it as the top of the tree without needing an explicit
 * "is this a root" flag.
 */
export function wbsAncestorChain(wbsId: string, wbsById: Map<string, WbsNode>): string[] {
  // Exported (not just used internally by activityGroupPath) so the detail
  // panel can render an activity's full WBS path - "Design > Civil >
  // Drainage" (brief section 17) rather than a raw wbs_id - without
  // reimplementing the EPS-boundary walk described above.
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = wbsId;
  while (current && wbsById.has(current) && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = wbsById.get(current)!.parentId;
  }
  return chain.reverse();
}

/** One (groupedBy, key, label) tuple per group level for this activity. */
function activityGroupPath(
  activity: Activity,
  groupBy: string[],
  wbsById: Map<string, WbsNode>,
  builtIns: Set<string>,
): PathEntry[] {
  const path: PathEntry[] = [];
  for (const level of groupBy) {
    if (builtIns.has(level)) {
      // Derived from the activity's own fields rather than from a
      // classification the file carries (builtInDimensions.ts). Always one
      // flat level - none of these nest.
      const value = BUILT_IN_DIMENSIONS[level](activity);
      path.push(value ? [level, value, value] : [level, `(no ${level})`, `(No ${level})`]);
    } else if (level === WBS_KEY) {
      const wbsId = activity.wbsId;
      if (!wbsId) {
        path.push([WBS_KEY, "(no WBS)", "(No WBS)"]);
        continue;
      }
      for (const nodeId of wbsAncestorChain(wbsId, wbsById)) {
        const node = wbsById.get(nodeId)!;
        path.push([WBS_KEY, nodeId, node.name]);
      }
    } else {
      const value = activity.codes?.[level];
      if (!value) {
        path.push([level, `(no ${level})`, `(No ${level})`]);
        continue;
      }
      // A code *type* is one flat dimension, but P6 lets the values inside
      // it nest (parent_actv_code_id - activity_codes.py). When they do, the
      // level expands into that value's chain, exactly as WBS expands into
      // its ancestor chain - so "Civil > Drainage > Culverts" renders as
      // three tiers instead of collapsing to the leaf. Only present when the
      // value genuinely nests; a flat type falls through to the single-entry
      // case below and behaves exactly as it always did.
      const chain = activity.codePaths?.[level];
      if (chain && chain.length > 1) {
        // Keyed by the path so far, not by value name alone: two different
        // parents can legitimately contain a child of the same name, and
        // keying on the name would merge them into one group.
        for (let depth = 0; depth < chain.length; depth++) {
          path.push([level, chain.slice(0, depth + 1).join(" > "), chain[depth]]);
        }
        continue;
      }
      path.push([level, value, value]);
    }
  }
  return path;
}

/**
 * `builtInDimensions` names which entries in `groupBy` are to be resolved as
 * built-in dimensions rather than as activity code types. It is the caller's
 * call rather than a lookup in BUILT_IN_DIMENSIONS because the two
 * namespaces can collide: a real file is perfectly entitled to have an
 * activity code type named "Status", and if it does, the file's own data has
 * to win. The caller knows which of the two the user picked from the
 * group-by control; the engine cannot tell from the name alone. Defaults to
 * none, so a caller that only groups by WBS and code types is unaffected.
 */
export function buildGroupTree(
  activities: Activity[],
  wbsNodes: WbsNode[],
  groupBy: string[],
  builtInDimensions: string[] = [],
): GroupNode[] {
  const wbsById = new Map(wbsNodes.map((n) => [n.id, n]));
  const builtIns = new Set(builtInDimensions.filter((name) => name in BUILT_IN_DIMENSIONS));

  // pathKey is used only internally to detect "has this exact group already
  // been created" - never exposed. Group ids are short and sequential
  // (g1, g2, ...), assigned in first-encounter order, matching the backend
  // fix from decisions.md #9 (the joined-path id scheme measurably inflated
  // payload size at real tree sizes).
  const pathKeyToId = new Map<string, string>();
  const groups = new Map<string, GroupNode>();
  const groupDates = new Map<string, Array<[string | null, string | null]>>();
  const groupBarRoleDates = new Map<string, Map<string, Array<[string | null, string | null]>>>();
  let nextId = 1;

  for (const activity of activities) {
    const path = activityGroupPath(activity, groupBy, wbsById, builtIns);
    if (path.length === 0) continue;

    let parentId: string | null = null;
    const pathKeyParts: string[] = [];
    for (let depth = 0; depth < path.length; depth++) {
      const [groupedBy, key, label] = path[depth];
      pathKeyParts.push(JSON.stringify([groupedBy, key]));
      const pathKey = pathKeyParts.join("");

      let groupId = pathKeyToId.get(pathKey);
      if (groupId === undefined) {
        groupId = `g${nextId++}`;
        pathKeyToId.set(pathKey, groupId);
        groups.set(groupId, {
          id: groupId,
          label,
          type: "group",
          groupedBy,
          parentId,
          depth,
          childIds: [],
          expanded: true,
          summaryStart: null,
          summaryFinish: null,
          summaryBars: [],
          ...(groupedBy === WBS_KEY && wbsById.get(key)?.baseline
            ? { baseline: wbsById.get(key)!.baseline }
            : {}),
        });
        groupDates.set(groupId, []);
        groupBarRoleDates.set(groupId, new Map());
        if (parentId !== null) {
          groups.get(parentId)!.childIds.push(groupId);
        }
      }

      groupDates.get(groupId)!.push([activity.start ?? null, activity.finish ?? null]);
      const roleDates = groupBarRoleDates.get(groupId)!;
      for (const bar of activityBars(activity)) {
        if (!roleDates.has(bar.role)) roleDates.set(bar.role, []);
        roleDates.get(bar.role)!.push([bar.start, bar.finish]);
      }
      parentId = groupId;
    }

    groups.get(parentId as string)!.childIds.push(activity.activityId);
  }

  for (const [groupId, dates] of groupDates) {
    const starts = dates.map(([s]) => s).filter((s): s is string => s !== null);
    const finishes = dates.map(([, f]) => f).filter((f): f is string => f !== null);
    const group = groups.get(groupId)!;
    group.summaryStart = starts.length ? starts.reduce((a, b) => (a < b ? a : b)) : null;
    group.summaryFinish = finishes.length ? finishes.reduce((a, b) => (a > b ? a : b)) : null;

    const roleDates = groupBarRoleDates.get(groupId)!;
    group.summaryBars = Array.from(roleDates, ([role, roleDatePairs]) => {
      const roleStarts = roleDatePairs.map(([s]) => s).filter((s): s is string => s !== null);
      const roleFinishes = roleDatePairs.map(([, f]) => f).filter((f): f is string => f !== null);
      return {
        role,
        start: roleStarts.length ? roleStarts.reduce((a, b) => (a < b ? a : b)) : null,
        finish: roleFinishes.length ? roleFinishes.reduce((a, b) => (a > b ? a : b)) : null,
      };
    });
  }

  return Array.from(groups.values());
}
