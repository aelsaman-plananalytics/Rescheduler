/**
 * Rescheduler's programme, in the shape the viewer reads.
 *
 * The viewer came from Gantt-Viewer and keeps its own model, which is the
 * point: it is tested against that model and porting it would have meant
 * rewriting thirty files to say the same thing differently. This is the one
 * seam between the two, so there is exactly one place where a field is
 * renamed or a unit converted.
 *
 * Two conversions happen here and nowhere else:
 *
 * - **Hours become days.** P6 stores duration, float and lag in hours and the
 *   API passes them through untouched; the viewer reads days. The conversion
 *   uses each activity's own calendar, because five days is forty hours on an
 *   eight-hour calendar and sixty on a twelve-hour one.
 * - **A change becomes a second bar.** The viewer already draws an activity
 *   as a list of bars by role, built for comparing a baseline against the
 *   current schedule. That is the same question a reschedule asks, so a
 *   changed activity gets a `baseline` bar where it was and a `current` bar
 *   where it is, and every rollup, variance and group span the viewer already
 *   computes applies without being asked.
 */

import type { Activity, Relationship, WbsNode } from "./grouping/types";
import type {
  Activity as Row,
  Baseline,
  BaselineVariance,
  Change,
  Diff,
  Link,
  PendingEdit,
  Programme,
  WbsNode as ApiWbs,
} from "./types";

/** P6's own codes, in the words the viewer's status logic expects. */
const STATUS: Record<string, string> = {
  TK_NotStart: "Not Started",
  TK_Active: "In Progress",
  TK_Complete: "Complete",
};

const LINK_TYPE: Record<string, string> = {
  PR_FS: "FS",
  PR_SS: "SS",
  PR_FF: "FF",
  PR_SF: "SF",
};

function days(hours: number | null, perDay: number): number | null {
  if (hours === null || hours === undefined) return null;
  return hours / (perDay || 8);
}

/** Working hours as days, to one decimal place, for the variance columns. */
function varianceDays(hours: number | null, perDay: number): number | null {
  const d = days(hours, perDay);
  return d === null ? null : Math.round(d * 10) / 10;
}

/** Whole days between two dates, for the variance columns. */
function daysBetween(from: string | null, to: string | null): number | null {
  if (!from || !to) return null;
  const a = new Date(from.slice(0, 10));
  const b = new Date(to.slice(0, 10));
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function toWbsNodes(
  wbs: ApiWbs[],
  /** An imported P6 baseline, whose WBS figures are measured on the project
   * calendar and so are converted on its hours per day. */
  baseline: Baseline | null = null,
  hoursPerDay = 8,
): WbsNode[] {
  const measured = new Map((baseline?.wbs ?? []).map((v) => [v.key, v]));
  return wbs.map((node) => {
    const v = measured.get(node.wbs_id);
    return {
      id: node.wbs_id,
      parentId: node.parent_wbs_id,
      name: node.name,
      shortName: node.short_name,
      ...(v
        ? {
            baseline: {
              start: v.bl_start,
              finish: v.bl_finish,
              startVarianceDays: varianceDays(v.start_variance_hours, hoursPerDay),
              finishVarianceDays: varianceDays(v.finish_variance_hours, hoursPerDay),
            },
          }
        : {}),
    };
  });
}

function relationshipsOf(links: Link[], byId: Map<string, Row>) {
  const predecessors = new Map<string, Relationship[]>();
  const successors = new Map<string, Relationship[]>();

  const add = (into: Map<string, Relationship[]>, key: string, value: Relationship) => {
    const list = into.get(key);
    if (list) list.push(value);
    else into.set(key, [value]);
  };

  for (const link of links) {
    const pred = byId.get(link.pred_task_id);
    const succ = byId.get(link.task_id);
    if (!pred || !succ) continue;
    const type = LINK_TYPE[link.pred_type] ?? "Unknown";
    const lagDays = days(link.lag_hr_cnt, succ.hours_per_day);

    // Each side names the *other* activity, which is how the viewer reads it.
    add(predecessors, link.task_id, {
      activityId: pred.task_code,
      activityName: pred.task_name,
      type,
      lagDays,
    });
    add(successors, link.pred_task_id, {
      activityId: succ.task_code,
      activityName: succ.task_name,
      type,
      lagDays,
    });
  }
  return { predecessors, successors };
}

/**
 * The programme as the viewer reads it, with the change set folded in.
 *
 * `rows` are already the rescheduled dates; `diff` is only consulted for
 * where each changed activity used to be.
 */
export function toActivities(
  programme: Programme,
  rows: Row[],
  diff: Diff | null,
  /**
   * Changes that have been asked for but not yet run.
   *
   * Each one adds a hollow `proposed` bar where the activity has been asked
   * to go. Without it a drag looks like it did nothing: the bar springs back,
   * because the dates really have not moved - the engine has not run - and the
   * only sign left is a button somewhere down the page.
   *
   * The proposed bar keeps the current bar's span exactly rather than
   * recomputing a finish. Its span on the new dates is the engine's answer and
   * is not known yet, and guessing one would state a finish date nobody has
   * calculated.
   */
    unrun: PendingEdit[] = [],
  /**
   * An imported P6 baseline, measured against these rows. When present it
   * supplies the baseline bar, dates and variance for every activity in it,
   * in place of where a change moved an activity from.
   */
  baseline: Baseline | null = null,
): Activity[] {
  const byId = new Map(rows.map((r) => [r.task_id, r]));
  const planned = baseline
    ? new Map<string, BaselineVariance>(baseline.activities.map((v) => [v.key, v]))
    : null;
  const changes = new Map<string, Change>(
    (diff?.changes ?? []).filter((c) => c.moved).map((c) => [c.task_id, c]),
  );
  const { predecessors, successors } = relationshipsOf(programme.links, byId);
  const proposals = new Map(unrun.filter((e) => e.to).map((e) => [e.task_id, e]));
  // Codes are a property of the activity, not of a schedule run, so they are
  // read from the imported programme whatever row list is being shown.
  const imported = new Map(programme.activities.map((a) => [a.task_id, a]));

  return rows.map((r) => {
    const change = changes.get(r.task_id);
    const perDay = r.hours_per_day;

    const before = compareToBefore(r, change);
    const bars = [...before.bars];
    // The columns follow the P6 baseline when there is one; the bars never do.
    const fields = planned ? compareToBaseline(r, planned.get(r.task_id)) : before.fields;

    const asked = proposals.get(r.task_id);
    if (asked?.to) {
      const span = shift(r.early_start, r.early_finish, asked.to, asked.anchor);
      if (span) bars.push({ role: "proposed", ...span });
    }

    return {
      activityId: r.task_code,
      activityName: r.task_name,
      activityType: r.task_type,
      wbsId: r.wbs_id,
      start: r.early_start,
      finish: r.early_finish,
      totalFloat: days(r.total_float, perDay),
      remainingDuration: days(r.remaining_hours, perDay),
      originalDuration: days(r.original_hours ?? null, perDay),
      percentComplete: r.percent_complete ?? null,
      status: STATUS[r.status] ?? "Unknown",
      codes: imported.get(r.task_id)?.codes ?? r.codes ?? {},
      codePaths: imported.get(r.task_id)?.code_paths ?? r.code_paths ?? {},
      predecessors: predecessors.get(r.task_id) ?? [],
      successors: successors.get(r.task_id) ?? [],
      bars,
      ...fields,
    };
  });
}

type Bar = { role: string; start: string | null; finish: string | null };
type Compared = { bars: Bar[]; fields: Partial<Activity> };

/** The BL columns against an imported P6 baseline. An activity added since
 * has nothing to be measured against, so its columns are blank. */
function compareToBaseline(r: Row, v: BaselineVariance | undefined): Partial<Activity> {
  if (!v) return {};
  return {
    comparisonStatus: "matched",
    baselineStart: v.bl_start,
    baselineFinish: v.bl_finish,
    currentStart: r.early_start,
    currentFinish: r.early_finish,
    startVarianceDays: varianceDays(v.start_variance_hours, r.hours_per_day),
    finishVarianceDays: varianceDays(v.finish_variance_hours, r.hours_per_day),
  };
}

/** Against where the activity was before the change set moved it. Variance
 * uses P6's sign here too - before minus after - so a column means the same
 * thing whichever comparison is on screen. */
function compareToBefore(r: Row, change: Change | undefined): Compared {
  const current: Bar = { role: "current", start: r.early_start, finish: r.early_finish };
  if (!change) return { bars: [current], fields: {} };
  return {
    bars: [
      { role: "baseline", start: change.early_start_before, finish: change.early_finish_before },
      current,
    ],
    fields: {
      comparisonStatus: "matched",
      baselineStart: change.early_start_before,
      baselineFinish: change.early_finish_before,
      currentStart: r.early_start,
      currentFinish: r.early_finish,
      startVarianceDays: daysBetween(r.early_start, change.early_start_before),
      finishVarianceDays: daysBetween(r.early_finish, change.early_finish_before),
    },
  };
}


/**
 * The same bar, moved to the day it was dragged to.
 *
 * Anchored on whichever end was dragged, keeping the span: a start drag fixes
 * the start and carries the finish along, a finish drag the other way round.
 */
function shift(
  start: string | null,
  finish: string | null,
  toDay: string,
  anchor: "start" | "finish",
): { start: string; finish: string } | null {
  if (!start || !finish) return null;
  const asUtc = (iso: string) =>
    new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : `${iso}Z`).getTime();
  const from = asUtc(start);
  const to = asUtc(finish);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;

  const span = to - from;
  // Keep the time of day the activity already has; the drag chose a day.
  const time = (anchor === "start" ? start : finish).slice(10);
  const anchored = asUtc(`${toDay}${time || "T00:00:00"}`);
  if (Number.isNaN(anchored)) return null;

  const movedStart = anchor === "start" ? anchored : anchored - span;
  return {
    start: new Date(movedStart).toISOString().slice(0, 19),
    finish: new Date(movedStart + span).toISOString().slice(0, 19),
  };
}
