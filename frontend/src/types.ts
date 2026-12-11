/** Mirrors backend/app/api/schemas.py. Dates arrive as ISO strings. */

import type { ConstraintType } from "./constraints";

export interface Activity {
  task_id: string;
  task_code: string;
  task_name: string;
  task_type: string;
  status: string;
  wbs_id: string | null;
  remaining_hours: number | null;
  original_hours?: number | null;
  /** P6's activity % complete, by the activity's percent complete type. */
  percent_complete?: number | null;
  /** The activity's own calendar: days typed in convert on this, not the project's. */
  hours_per_day: number;
  /** Activity codes: type to assigned value. Empty when the file has none. */
  codes?: Record<string, string>;
  /** Root-to-leaf value chain, only for code values that nest. */
  code_paths?: Record<string, string[]>;
  early_start: string | null;
  early_finish: string | null;
  total_float: number | null;
  is_critical: boolean;
  constraint: string | null;
  constraint_date: string | null;
  /** P6's secondary constraint, and its date. */
  constraint2?: string | null;
  constraint_date2?: string | null;
}

/**
 * Something the tool cannot tell you about this programme.
 * "unsupported" means the numbers will be wrong; "unverified" means the
 * behaviour is implemented but has never been checked against P6.
 */
export interface Limitation {
  code: string;
  severity: "unsupported" | "unverified";
  message: string;
  count: number;
}

export interface WbsNode {
  wbs_id: string;
  parent_wbs_id: string | null;
  name: string;
  short_name: string;
  path: string;
  activity_count: number;
}

export interface Link {
  pred_task_id: string;
  task_id: string;
  pred_type: string;
  lag_hr_cnt: number;
}

/**
 * One proposed change to the logic.
 *
 * Unlike an activity edit it is keyed by both ends and the type together,
 * because a pair may carry two relationships of different types - the
 * FS-and-FF ladder, which five pairs in the real fixture use.
 */
export interface PendingLink extends Link {
  action: "add" | "remove";
  pred_code: string;
  task_code: string;
  /** For showing its lag in days, as P6 does. */
  hoursPerDay?: number;
}

export interface Programme {
  id: string;
  name: string;
  /** P6's Project ID - the same in every update of one project. Saved views
   * are kept against it. */
  project_code?: string | null;
  data_date: string | null;
  completion: string | null;
  hours_per_day: number;
  activity_count: number;
  relationship_count: number;
  critical_count: number;
  critical_by: string;
  limitations: Limitation[];
  activities: Activity[];
  wbs: WbsNode[];
  links: Link[];
}

/**
 * One proposed change, held by the browser until it is sent.
 *
 * `to` moves the activity, `durationHours` changes how long it takes, and
 * either may be null - a change can be one, the other, or both. The `from`
 * fields are the baseline values, kept for display: the report and the change
 * list both have to say what is being changed *from*, and the baseline is what
 * the server applies every change against.
 */
export interface PendingEdit {
  task_id: string;
  task_code: string;
  task_name: string;
  to: string | null;
  anchor: "start" | "finish";
  /** The P6 constraint that holds the date; null means P6 will pull it back. */
  constraint: ConstraintType | null;
  /** The secondary constraint, set or taken off ("CS_NONE"); absent leaves
   * the activity's own as it is. */
  constraint2?: ConstraintType;
  /** Its day, yyyy-mm-dd. */
  to2?: string | null;
  from: string | null;
  durationHours: number | null;
  fromDurationHours: number | null;
  hoursPerDay: number;
}

export interface Change {
  task_id: string;
  task_code: string;
  task_name: string;
  early_start_before: string | null;
  early_start_after: string | null;
  early_finish_before: string | null;
  early_finish_after: string | null;
  total_float_before: number | null;
  total_float_after: number | null;
  float_lost: number | null;
  critical_before: boolean;
  critical_after: boolean;
  moved: boolean;
  became_critical: boolean;
  went_negative: boolean;
}

/**
 * One activity (keyed by task_id) or WBS node (by wbs_id) against an imported
 * P6 baseline. Variance is P6's: baseline minus current, in working hours, so
 * negative is behind.
 */
export interface BaselineVariance {
  key: string;
  bl_start: string | null;
  bl_finish: string | null;
  start_variance_hours: number | null;
  finish_variance_hours: number | null;
}

/** The programme measured against an imported P6 baseline. */
export interface Baseline {
  name: string;
  data_date: string | null;
  matched_count: number;
  /** Activity IDs in the programme but not the baseline. */
  added: string[];
  /** Activity IDs in the baseline but no longer in the programme. */
  deleted: string[];
  bl_completion: string | null;
  completion_variance_hours: number | null;
  activities: BaselineVariance[];
  wbs: BaselineVariance[];
}

/** One activity on a driving path into a milestone, and what zeroing it did. */
export interface Force {
  task_id: string;
  task_code: string;
  task_name: string;
  remaining_hours: number | null;
  critical: boolean;
  /** Drives the milestone directly, rather than further back. */
  driving: boolean;
  /** Working hours the milestone came in by, on its own calendar. */
  pull_hours: number | null;
  finish_after: string | null;
  /** Activity IDs setting the milestone's date once this one is zeroed. */
  held_by: string[];
  held_by_constraint: boolean;
  /** Why it was not tested, when it was not. */
  skipped: string | null;
  /** Why one that brought the milestone in by nothing did not. */
  case: "constraint" | "shared_root" | "uncuttable_root" | "separate_chains" | "data_date" | null;
  /** Where its chain meets the one still holding the milestone. */
  meets_at: string[];
}

/** Which activities upstream of a milestone can bring it in, and by how much. */
export interface CriticalForce {
  milestone_id: string;
  milestone_code: string;
  milestone_name: string;
  finish: string | null;
  held_by: string[];
  held_by_constraint: boolean;
  forces: Force[];
  /** Upstream of the milestone but on no driving path, so not tested. */
  off_path: number;
}

/** A critical force run on the server, and how far it has got. */
export interface CriticalForceJob {
  id: string;
  milestone_id: string;
  status: "running" | "done" | "failed" | "cancelled";
  /** Activities tested so far, out of `total`. */
  done: number;
  total: number;
  result: CriticalForce | null;
  error: string | null;
}

/** A date asked for with no constraint, and where the reschedule put it. */
export interface PulledBack {
  task_id: string;
  task_code: string;
  anchor: "start" | "finish";
  asked: string;
  scheduled: string | null;
  /** What sets the date it went to: Activity IDs, or empty for the data date. */
  held_by: string[];
}

export interface Diff {
  completion_before: string | null;
  completion_after: string | null;
  slip_hours: number | null;
  slip_days: number | null;
  replaced_constraints: string[];
  moved_count: number;
  unchanged_count: number;
  changes: Change[];
  newly_critical: string[];
  newly_negative: string[];
  /** Dates asked for with nothing to hold them, so the reschedule put them back. */
  pulled_back?: PulledBack[];
  /** The rescheduled programme against the P6 baseline, when one is loaded. */
  baseline?: Baseline | null;  
}

export const TASK_TYPE_LABELS: Record<string, string> = {
  TT_Task: "Task",
  TT_Mile: "Start milestone",
  TT_FinMile: "Finish milestone",
  TT_LOE: "Level of effort",
  TT_WBS: "WBS summary",
  TT_Rsrc: "Resource dependent",
};

export const LINK_TYPE_LABELS: Record<string, string> = {
  PR_FS: "FS",
  PR_SS: "SS",
  PR_FF: "FF",
  PR_SF: "SF",
};

export const STATUS_LABELS: Record<string, string> = {
  TK_NotStart: "Not started",
  TK_Active: "In progress",
  TK_Complete: "Complete",
};
