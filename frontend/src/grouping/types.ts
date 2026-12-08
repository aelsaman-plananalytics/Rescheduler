/** GroupNode and related types - generic, no knowledge of WBS/Discipline/anything specific. */

export interface GroupNode {
  id: string;
  label: string;
  type: "group";
  groupedBy: string;
  parentId: string | null;
  depth: number;
  childIds: string[];
  expanded: boolean;
  summaryStart: string | null;
  summaryFinish: string | null;
  /** Rolled-up start/finish per bar role across every descendant activity
   * (e.g. one "baseline" entry and one "current" entry once a comparison
   * is loaded, matching Activity.bars) - kept separate per role rather
   * than blended into one range, since a group's baseline rollup and
   * current rollup are two different questions ("where did we plan for
   * this group to be" vs "where is it now"), not one. Without a loaded
   * comparison, every activity carries a single "current" bar, so this is
   * just one entry - the same range summaryStart/summaryFinish already
   * describe. */
  summaryBars: BarSpec[];
  /** A WBS group's own figures against an imported P6 baseline, summarised
   * over its whole branch the way P6 summarises a WBS band. Absent for
   * groups that are not WBS nodes, and when no baseline is loaded. */
  baseline?: WbsBaseline;
}

export interface WbsBaseline {
  start: string | null;
  finish: string | null;
  startVarianceDays: number | null;
  finishVarianceDays: number | null;
}

export interface WbsNode {
  id: string;
  parentId: string | null;
  name: string;
  shortName: string;
  baseline?: WbsBaseline;
}

/** One bar to draw for an activity. A list, not a single start/finish pair,
 * from the first version - one entry today ("current"), a second ("baseline")
 * once baseline-vs-current comparison lands, without restructuring callers
 * (architecture.md section 4 / section 6, decisions.md #3). */
export interface BarSpec {
  role: string;
  start: string | null;
  finish: string | null;
}

/** One end of a relationship, from the perspective of the activity whose
 * predecessors/successors list it appears in - activityId always names the
 * *other* activity (relationships.py). */
export interface Relationship {
  activityId: string;
  activityName?: string | null;
  /** "FS" | "SS" | "FF" | "SF", or "Unknown" for a P6 code the parser
   * doesn't recognize - deliberately a plain string, since an unmapped
   * code must not fail the upload. */
  type: string;
  /** Days, converted from P6's hours. Negative is a lead, not an error. */
  lagDays?: number | null;
}

export interface Activity {
  activityId: string;
  activityName?: string | null;
  activityType?: string | null;
  wbsId?: string | null;
  start?: string | null;
  finish?: string | null;
  /** Parsed by the backend from the start, but previously absent from this
   * type and therefore invisible to the whole frontend - the parser has
   * always sent them (parser.py), nothing else needed to change to surface
   * them (brief section 5 lists both as Core). */
  actualStart?: string | null;
  actualFinish?: string | null;
  totalFloat?: number | null;
  percentComplete?: number | null;
  originalDuration?: number | null;
  remainingDuration?: number | null;
  /** P6's own status_code, mapped ("Not Started" | "In Progress" |
   * "Complete", or "Unknown" for an unrecognized code). Absent when the
   * export omits status_code, in which case status is derived from
   * progress instead - see activityStatus.ts. */
  status?: string | null;
  codes?: Record<string, string>;
  /** Root-to-leaf value chain per code type, present only for code values
   * that actually nest (activity_codes.py). A flat code type is absent
   * entirely, so `codes` remains the single answer for the common case. */
  codePaths?: Record<string, string[]>;
  /** Always present (possibly empty) on a backend-parsed activity, so
   * consumers can read them unconditionally; optional here because demo/
   * fixture activities constructed in the frontend don't set them. */
  predecessors?: Relationship[];
  successors?: Relationship[];
  bars?: BarSpec[];
  /** Present only once a baseline-vs-current comparison is loaded
   * (matcher.py) - absent, not a default value, for a single-schedule
   * activity, since "matched against nothing" isn't a real status. */
  comparisonStatus?: "matched" | "added" | "deleted";
  baselineStart?: string | null;
  baselineFinish?: string | null;
  currentStart?: string | null;
  currentFinish?: string | null;
  startVarianceDays?: number | null;
  finishVarianceDays?: number | null;
}
