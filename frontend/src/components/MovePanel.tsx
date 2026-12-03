import { useEffect, useState } from "react";

import { formatDateTime, formatDays, toInputDate } from "../format";
import type { Activity } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  activity: Activity;
  hoursPerDay: number;
  busy: boolean;
  onMove: (day: string, anchor: "start" | "finish", hard: boolean) => void;
  onReset: () => void;
}

export function MovePanel({ activity, hoursPerDay, busy, onMove, onReset }: Props) {
  const [anchor, setAnchor] = useState<"start" | "finish">("start");
  const [hard, setHard] = useState(false);
  const [day, setDay] = useState("");

  const anchored = anchor === "start" ? activity.early_start : activity.early_finish;

  useEffect(() => {
    setDay(toInputDate(anchored));
  }, [activity.task_id, anchor, anchored]);

  const unchanged = day === toInputDate(anchored);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>Move</h2>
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
          if (day) onMove(day, anchor, hard);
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

        <button type="submit" disabled={busy || !day || unchanged}>
          {busy ? "Rescheduling..." : "Reschedule"}
        </button>
        {unchanged && <p className="hint">That is where it already sits.</p>}
      </form>
    </section>
  );
}
