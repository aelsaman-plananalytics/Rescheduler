/** Mirrors backend/app/api/schemas.py. Dates arrive as ISO strings. */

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
  early_start: string | null;
  early_finish: string | null;
  total_float: number | null;
  is_critical: boolean;
  constraint: string | null;
  constraint_date: string | null;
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
}

export interface Programme {
  id: string;
  name: string;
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
  hard: boolean;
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
