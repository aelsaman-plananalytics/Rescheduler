import { constraintLabel } from "../constraints";
import { formatDateTime, formatDays, formatFloat, formatVariance } from "../format";
import type { Activity, BaselineVariance, WbsNode } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  /** The activity as imported. */
  imported: Activity;
  /** The same activity with the last reschedule applied; the imported one
   * when nothing has been rescheduled. */
  now: Activity;
  wbs: WbsNode[];
  /** Its row in the P6 baseline comparison, when a baseline is loaded. */
  baseline: BaselineVariance | null;
  predecessorCount: number;
  successorCount: number;
  onClose: () => void;
}

/**
 * Everything about the activity that was clicked, as P6's activity details
 * would show it - opened by a click on its row or its bar.
 *
 * Dates and float are shown as they stand now. Once a change has been
 * rescheduled they can differ from the programme as imported, and then both
 * are shown, because "where it is now" and "where it was" are the two
 * questions a planner asks of a moved activity.
 */
export function ActivityPanel({
  imported,
  now,
  wbs,
  baseline,
  predecessorCount,
  successorCount,
  onClose,
}: Props) {
  const perDay = imported.hours_per_day || 8;
  const wbsPath = wbs.find((w) => w.wbs_id === imported.wbs_id)?.path ?? "";
  const moved =
    now.early_start !== imported.early_start ||
    now.early_finish !== imported.early_finish ||
    now.total_float !== imported.total_float;

  return (
    <section className="panel activity-panel" aria-label="Activity details">
      <header className="panel-head">
        <h2>Activity</h2>
        <button className="link" onClick={onClose} aria-label="Close activity details">
          Close
        </button>
      </header>

      <p className="mono code">{imported.task_code}</p>
      <p className="name">{imported.task_name}</p>
      {wbsPath && <p className="muted wbs-path">{wbsPath}</p>}

      <dl className="details">
        <Row label="Type" value={TASK_TYPE_LABELS[imported.task_type] ?? imported.task_type} />
        <Row label="Status" value={STATUS_LABELS[imported.status] ?? imported.status} />
        {imported.percent_complete != null && (
          <Row label="% complete" value={`${Math.round(imported.percent_complete)}%`} mono />
        )}
        {imported.original_hours != null && (
          <Row label="Original duration" value={formatDays(imported.original_hours, perDay)} mono />
        )}
        <Row label="Remaining duration" value={formatDays(imported.remaining_hours, perDay)} mono />
        <Row label="Start" value={formatDateTime(now.early_start)} mono />
        <Row label="Finish" value={formatDateTime(now.early_finish)} mono />
        <Row label="Total float" value={formatFloat(now.total_float, perDay)} mono />
        <Row label="Critical" value={now.is_critical ? "Yes" : "No"} />
        <Row
          label="Constraint"
          value={
            imported.constraint
              ? `${constraintLabel(imported.constraint)}${imported.constraint_date ? ` ${formatDateTime(imported.constraint_date)}` : ""}`
              : "None"
          }
        />
        {imported.constraint2 && (
          <Row
            label="Secondary constraint"
            value={`${constraintLabel(imported.constraint2)}${imported.constraint_date2 ? ` ${formatDateTime(imported.constraint_date2)}` : ""}`}
          />
        )}
        <Row label="Predecessors" value={String(predecessorCount)} mono />
        <Row label="Successors" value={String(successorCount)} mono />
      </dl>

      {moved && (
        <>
          <h3>As imported</h3>
          <dl className="details">
            <Row label="Start" value={formatDateTime(imported.early_start)} mono />
            <Row label="Finish" value={formatDateTime(imported.early_finish)} mono />
            <Row label="Total float" value={formatFloat(imported.total_float, perDay)} mono />
          </dl>
        </>
      )}

      {baseline && (
        <>
          <h3>Against the baseline</h3>
          <dl className="details">
            <Row label="BL start" value={formatDateTime(baseline.bl_start)} mono />
            <Row label="BL finish" value={formatDateTime(baseline.bl_finish)} mono />
            <Row label="Start variance" value={formatVariance(baseline.start_variance_hours, perDay)} mono />
            <Row label="Finish variance" value={formatVariance(baseline.finish_variance_hours, perDay)} mono />
          </dl>
        </>
      )}
    </section>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={mono ? "mono" : undefined}>{value}</dd>
    </div>
  );
}
