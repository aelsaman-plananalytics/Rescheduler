import type { Activity, WbsNode } from "../grouping/types";
import { withWbsDescendants } from "../table/expandToLevel";

/**
 * Work out which disciplines a loaded schedule actually contains, so views
 * can be generated for them instead of being typed out by hand.
 *
 * **Why detection rather than a fixed list.** The disciplines in a schedule
 * are a property of that schedule, not of this app. A hardcoded Civil /
 * Structural / MEP list is right for exactly one project and quietly wrong
 * for the next - it would offer disciplines a file does not have and miss the
 * ones it does. It also rots: a seeded "Civil" view that enumerates four code
 * values by hand silently stops covering Civil the moment a fifth is added.
 *
 * **Two places a discipline hides, and both are read.** Real exports split
 * about evenly: some carry an Activity Code type for it, others encode it as
 * a WBS level and carry no codes at all (plenty of files have no activity
 * codes whatsoever - decisions.md #36). Reading only one source would find
 * nothing in half of real files.
 *
 * **The WBS half is a heuristic and is treated as one.** A WBS node's name is
 * free text, so recognising "Civil" in it means matching against a vocabulary
 * of discipline words - which cannot be complete and will occasionally match
 * something that is not a discipline. That is acceptable here because of what
 * the result is used for: a *suggested* set of views that a person reviews
 * before creating. It would not be acceptable if anything were derived from it
 * automatically, which is why nothing is.
 *
 * Activity codes win over WBS when both name the same discipline: a code is a
 * deliberate classification somebody applied, while a WBS name is a string
 * that happened to contain the word.
 */

/**
 * Discipline words recognised in WBS node names and in code *values*.
 *
 * Deliberately a visible, editable list rather than something clever. It
 * covers the vocabulary seen in the real exports sampled for this project
 * plus the obvious neighbours; a site with its own house terms should add
 * them here, which is a one-line change precisely because this is a plain
 * list.
 *
 * Order matters only for multi-word terms: they are tested before their own
 * single words, so "Public Health" is not reported as "Health".
 */
export const DISCIPLINE_WORDS: readonly string[] = [
  // Multi-word first - see above.
  "Public Health",
  "Fit Out",
  "Building Services",
  "Civil Engineering",
  // Core disciplines.
  "Civil",
  "Structural",
  "Structures",
  "Architectural",
  "Architecture",
  "Mechanical",
  "Electrical",
  "MEP",
  "Plumbing",
  "HVAC",
  // Common sub-disciplines that appear as a level in their own right.
  "Drainage",
  "Earthworks",
  "Geotechnical",
  "Piling",
  "Foundations",
  "Steelwork",
  "Concrete",
  "Highways",
  "Roads",
  "Utilities",
  "Landscape",
  "Facade",
  "Cladding",
  "Roofing",
  "Fire",
  "Rail",
  "Signalling",
  "Telecoms",
  "Commissioning",
];

/** Code type names that are a discipline by their own name, whatever their
 * values look like. Matched case-insensitively. */
const DISCIPLINE_TYPE_NAMES = ["discipline", "disciplines", "trade", "trades"];

/** Share of a code type's values that must be recognised discipline words
 * before the type is treated as a discipline dimension on value evidence
 * alone. Set high because a false positive here produces a confusing set of
 * suggested views; a type genuinely holding disciplines clears it easily. */
const VALUE_MATCH_THRESHOLD = 0.6;

export interface DetectedDiscipline {
  /** What to call it, in the schedule's own words. */
  name: string;
  /** Where it was found. Shown to the user, because "this came from a WBS
   * name" is a weaker claim than "this came from an Activity Code" and they
   * should be able to tell. */
  source: "code" | "wbs";
  /** The code type it came from, when source is "code". */
  codeType?: string;
  /** Activities this would show. A discipline matching nothing is not
   * offered - a view that can only ever be empty is noise. */
  activityCount: number;
  /** The filter that isolates it. This is what makes a generated view act as
   * a filter rather than just a different grouping. */
  filters: { codes: Record<string, string[]>; wbsIds: string[] };
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/[_\-/\\.,()[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The discipline words present in a piece of free text, as whole words.
 *
 * Whole-word matching rather than substring: "Civil" must not be found inside
 * "Civilian", and more importantly a three-letter term like "MEP" must not
 * match inside an unrelated code. A name can legitimately yield more than one
 * ("Mechanical and Electrical"), and both are reported rather than one being
 * picked arbitrarily.
 */
export function disciplineWordsIn(text: string): string[] {
  const haystack = ` ${normalise(text)} `;
  const found: string[] = [];
  for (const word of DISCIPLINE_WORDS) {
    const needle = ` ${normalise(word)} `;
    if (haystack.includes(needle) && !found.includes(word)) {
      // A term already matched as part of a longer phrase is skipped, so
      // "Public Health" does not also report "Health" - the longer terms are
      // listed first for exactly this.
      const alreadyCovered = found.some((existing) =>
        normalise(existing).split(" ").includes(normalise(word)),
      );
      if (!alreadyCovered) found.push(word);
    }
  }
  return found;
}

/**
 * The discipline a code value belongs to: its root when the value nests,
 * otherwise itself.
 *
 * P6 lets code values nest (Civil containing Drainage), and an activity is
 * assigned to the leaf. Grouping already walks that chain via `codePaths`;
 * filtering does not, which is why a per-discipline filter has to collect
 * every leaf under a parent rather than naming the parent.
 */
function rootValueFor(activity: Activity, type: string): string | null {
  const leaf = activity.codes?.[type];
  if (!leaf) return null;
  const path = activity.codePaths?.[type];
  return path && path.length > 0 ? path[0] : leaf;
}

function detectFromCodes(activities: Activity[]): DetectedDiscipline[] {
  // type -> root discipline -> set of leaf values that roll up to it
  const byType = new Map<string, Map<string, Set<string>>>();
  const counts = new Map<string, Map<string, number>>();

  for (const activity of activities) {
    for (const [type, leaf] of Object.entries(activity.codes ?? {})) {
      const root = rootValueFor(activity, type);
      if (!root) continue;
      if (!byType.has(type)) {
        byType.set(type, new Map());
        counts.set(type, new Map());
      }
      const roots = byType.get(type)!;
      if (!roots.has(root)) roots.set(root, new Set());
      roots.get(root)!.add(leaf);
      const typeCounts = counts.get(type)!;
      typeCounts.set(root, (typeCounts.get(root) ?? 0) + 1);
    }
  }

  const detected: DetectedDiscipline[] = [];

  for (const [type, roots] of byType) {
    const namedAsDiscipline = DISCIPLINE_TYPE_NAMES.includes(normalise(type));
    const rootNames = Array.from(roots.keys());
    const recognised = rootNames.filter((name) => disciplineWordsIn(name).length > 0);
    const looksLikeDisciplines =
      rootNames.length > 0 && recognised.length / rootNames.length >= VALUE_MATCH_THRESHOLD;

    if (!namedAsDiscipline && !looksLikeDisciplines) continue;

    for (const [root, leaves] of roots) {
      // When the type was identified by its *name*, every value counts - the
      // schedule has declared what this dimension is, and second-guessing it
      // against a word list would drop disciplines whose names we happen not
      // to know. When it was identified by its values, only the recognised
      // ones are offered, because the evidence is the word itself.
      if (!namedAsDiscipline && disciplineWordsIn(root).length === 0) continue;
      detected.push({
        name: root,
        source: "code",
        codeType: type,
        activityCount: counts.get(type)!.get(root) ?? 0,
        filters: { codes: { [type]: Array.from(leaves).sort() }, wbsIds: [] },
      });
    }
  }

  return detected;
}

function detectFromWbs(activities: Activity[], wbsNodes: WbsNode[]): DetectedDiscipline[] {
  const nodesByDiscipline = new Map<string, string[]>();

  for (const node of wbsNodes) {
    for (const word of disciplineWordsIn(node.name)) {
      if (!nodesByDiscipline.has(word)) nodesByDiscipline.set(word, []);
      nodesByDiscipline.get(word)!.push(node.id);
    }
  }

  const detected: DetectedDiscipline[] = [];
  for (const [word, nodeIds] of nodesByDiscipline) {
    // Descendants resolved here, not left to the caller: activities hang off
    // leaf nodes, so a branch node like "Civil" matches nothing by itself -
    // the same expansion the filter bar does when a WBS branch is ticked.
    const ids = new Set(withWbsDescendants(nodeIds, wbsNodes));
    const activityCount = activities.filter((a) => a.wbsId && ids.has(a.wbsId)).length;
    detected.push({
      name: word,
      source: "wbs",
      activityCount,
      filters: { codes: {}, wbsIds: nodeIds },
    });
  }
  return detected;
}

/**
 * Every discipline this schedule appears to contain, best first.
 *
 * Sorted by how much of the schedule each covers rather than alphabetically:
 * the list is a set of suggestions, and the one covering four thousand
 * activities is more worth a view than the one covering six.
 */
export function detectDisciplines(
  activities: Activity[],
  wbsNodes: WbsNode[],
): DetectedDiscipline[] {
  const fromCodes = detectFromCodes(activities);
  const claimed = new Set(fromCodes.map((d) => normalise(d.name)));

  // Activity codes win: a code is a classification somebody deliberately
  // applied, while a WBS name is free text that happened to contain the word.
  const fromWbs = detectFromWbs(activities, wbsNodes).filter(
    (d) => !claimed.has(normalise(d.name)),
  );

  return [...fromCodes, ...fromWbs]
    .filter((d) => d.activityCount > 0)
    .sort((a, b) => b.activityCount - a.activityCount || a.name.localeCompare(b.name));
}

/** What a generated view is called. Prefixed so a generated view cannot
 * silently overwrite one somebody wrote themselves - saving by name replaces
 * in place, which is right for "save over my own view" and wrong for a
 * machine deciding to. */
export function disciplineViewName(discipline: DetectedDiscipline): string {
  return `Discipline: ${discipline.name}`;
}
