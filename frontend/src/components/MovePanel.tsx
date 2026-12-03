import { useEffect, useState } from "react";

import { formatDateTime, formatDays, toInputDate } from "../format";
import type { Activity, PendingMove } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  activity: Activity;
  pending: PendingMove | undefined;
  hoursPerDay: number;
  busy: boolean;
  onApply: (day: string, anchor: "start" | "finish", hard: boolean) => void;
  onRemove: () => void;
  onReset: () => void;
}

/**
 * Where a change is defined.
 *
 * The dates shown are the activity's in the **baseline**, because that is what
 * the server applies every change against. Showing it where the current change
 * set has put it would invite a move relative to a state that is about to be
 * discarded and recomputed.
 */
export function MovePanel({
  activity,
  pending,
  hoursPerDay,
  busy,
  onApply,
  onRemove,
  onReset,
}: Props) {
  const [anchor, setAnchor] = useState<"start" | "finish">("start");
  const [hard, setHard] = useState(false);
  const [day, setDay] = useState("");

  const anchored = anchor === "start" ? activity.early_start : activity.early_finish;

  // Changing activity picks up that activity's pending change, if it has one,
  // so the panel edits what is already proposed rather than silently adding a
  // second move the server would refuse.
  useEffect(() => {
    if (pending) {
      setAnchor(pending.anchor);
      setHard(pending.hard);
      setDay(pending.to);
    } else {
      setHard(false);
      setDay(toInputDate(anchored));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity.task_id]);

  useEffect(() => {
    if (!pending || pending.anchor !== anchor) setDay(toInputDate(anchored));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);

  const unchanged = day === toInputDate(anchored) && !pending;

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{pending ? "Change" : "Move"}</h2>
        <button className="link" onClick={onReset}>
          Clear
        </button>
      </header>

      <div className="selected-activity">
        <p className="mono code">{activity.task_code}</p>
        <p className="name">{activity.task_name}</p>
        <dl>
          <div>
            <dt>Type</dt>
            <dd>{TASK_TYPE_LABELS[activity.task_type] ?? activity.task_type}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{STATUS_LABELS[activity.status] ?? activity.status}</dd>
          </div>
          <div>
            <dt>Start</dt>
            <dd className="mono">{formatDateTime(activity.early_start)}</dd>
          </div>
          <div>
            <dt>Finish</dt>
            <dd className="mono">{formatDateTime(activity.early_finish)}</dd>
          </div>
          <div>
            <dt>Total float</dt>
            <dd className="mono">{formatDays(activity.total_float, hoursPerDay)}</dd>
          </div>
        </dl>
        <p className="hint">Dates as they stand in the imported programme.</p>
        {activity.constraint && (
          <p className="note">
            Already constrained: {activity.constraint} on{" "}
            {formatDateTime(activity.constraint_date)}. Moving it replaces that.
          </p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (day) onApply(day, anchor, hard);
        }}
      >
        <fieldset>
          <legend>Drag the</legend>
          <label>
            <input
              type="radio"
              checked={anchor === "start"}
              onChange={() => setAnchor("start")}
            />
            Start
          </label>
          <label>
            <input
              type="radio"
              checked={anchor === "finish"}
              onChange={() => setAnchor("finish")}
            />
            Finish
          </label>
        </fieldset>

        <label className="field">
          <span>To</span>
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
            required
          />
        </label>

        <label className="checkbox">
          <input
            type="checkbox"
            checked={hard}
            onChange={(e) => setHard(e.target.checked)}
          />
          Mandatory date
        </label>
        <p className="hint">
          {hard
            ? "Overrides the logic. The activity will sit on this date even if its predecessors have not finished, and the float can go negative."
            : "Start on or after. The logic still holds, so the activity moves no earlier than its predecessors allow."}
        </p>

        <div className="actions">
          <button type="submit" disabled={busy || !day || unchanged}>
            {busy
              ? "Rescheduling..."
              : pending
                ? "Update change"
                : "Add change"}
          </button>
          {pending && (
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={onRemove}
            >
              Remove
            </button>
          )}
        </div>
        {unchanged && <p className="hint">That is where it already sits.</p>}
      </form>
    </section>
  );
}
