import { formatDate, formatDateTime, formatDays } from "../format";
import type { PendingEdit, PendingLink } from "../types";
import { LINK_TYPE_LABELS } from "../types";

interface Props {
  edits: PendingEdit[];
  links: PendingLink[];
  busy: boolean;
  unrun: boolean;
  selectedId: string | null;
  onReschedule: () => void;
  onSelect: (taskId: string) => void;
  onRemove: (taskId: string) => void;
  onRemoveLink: (link: PendingLink) => void;
  onClear: () => void;
}

/**
 * The change set being proposed.
 *
 * It is listed rather than implied, because once there is more than one change
 * the impact figures below stop being attributable to any single one - and a
 * number whose cause you cannot see is the thing this tool spends most of its
 * effort avoiding.
 */
export function ChangeSetPanel({
  edits,
  links,
  busy,
  unrun,
  selectedId,
  onReschedule,
  onSelect,
  onRemove,
  onRemoveLink,
  onClear,
}: Props) {
  const total = edits.length + links.length;
  if (total === 0) return null;

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>
          {total} change{total === 1 ? "" : "s"}
        </h2>
        <button className="link" onClick={onClear} disabled={busy}>
          Clear all
        </button>
      </header>

      <button
        className="reschedule"
        onClick={onReschedule}
        disabled={busy || !unrun}
      >
        {busy ? "Rescheduling..." : unrun ? "Reschedule" : "Rescheduled"}
      </button>
      {unrun && (
        <p className="hint">
          Nothing below reflects these changes until the programme is run.
        </p>
      )}

      <ul className="changeset">
        {edits.map((e) => (
          <li
            key={e.task_id}
            className={e.task_id === selectedId ? "selected" : ""}
            onClick={() => onSelect(e.task_id)}
          >
            <div className="changeset-what">
              <span className="mono code">{e.task_code}</span>
              <span className="gantt-name">{e.task_name}</span>
            </div>

            {e.to && (
              <div className="changeset-when muted">
                {e.anchor === "start" ? "Start" : "Finish"}{" "}
                <span className="mono">{formatDateTime(e.from)}</span> &rarr;{" "}
                <span className="mono">{formatDate(`${e.to}T00:00:00`)}</span>
                {e.hard && <strong className="mandatory"> mandatory</strong>}
              </div>
            )}

            {e.durationHours !== null && (
              <div className="changeset-when muted">
                Duration{" "}
                <span className="mono">
                  {formatDays(e.fromDurationHours, e.hoursPerDay)}
                </span>{" "}
                &rarr;{" "}
                <span className="mono">
                  {formatDays(e.durationHours, e.hoursPerDay)}
                </span>
              </div>
            )}

            <button
              className="link remove"
              disabled={busy}
              onClick={(ev) => {
                ev.stopPropagation();
                onRemove(e.task_id);
              }}
              aria-label={`Remove the change to ${e.task_code}`}
            >
              Remove
            </button>
          </li>
        ))}

        {links.map((l) => (
          <li key={`${l.pred_task_id}|${l.task_id}|${l.pred_type}`} className="link-change">
            <div className="changeset-what">
              <span className="mono code">
                {l.action === "add" ? "Add" : "Cut"}{" "}
                {LINK_TYPE_LABELS[l.pred_type] ?? l.pred_type}
              </span>
            </div>
            <div className="changeset-when muted">
              <span className="mono">{l.pred_code}</span> &rarr;{" "}
              <span className="mono">{l.task_code}</span>
              {l.lag_hr_cnt !== 0 && l.action === "add" && (
                <span> with {l.lag_hr_cnt} hours lag</span>
              )}
            </div>
            <button
              className="link remove"
              disabled={busy}
              onClick={() => onRemoveLink(l)}
              aria-label="Undo this logic change"
            >
              Undo
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
