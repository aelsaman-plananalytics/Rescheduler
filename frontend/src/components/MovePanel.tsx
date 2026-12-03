import { useEffect, useState } from "react";

import { formatDateTime, formatDays, toInputDate } from "../format";
import type { Activity, PendingEdit } from "../types";
import { STATUS_LABELS, TASK_TYPE_LABELS } from "../types";

interface Props {
  activity: Activity;
  pending: PendingEdit | undefined;
  busy: boolean;
  onApply: (
    day: string | null,
    anchor: "start" | "finish",
    hard: boolean,
    durationHours: number | null,
  ) => void;
  onRemove: () => void;
  onReset: () => void;
}

/** Days in, hours out. P6 stores hours; planners work in days. */
const toDays = (hours: number | null, perDay: number) =>
  hours === null || hours === undefined ? "" : String(hours / (perDay || 8));

/**
 * Where a change is defined.
 *
 * The dates and duration shown are the activity's in the **baseline**, because
 * that is what the server applies every change against. Showing it where the
 * current change set has put it would invite a change relative to a state
 * that is about to be discarded and recomputed.
 */
export function MovePanel({
  activity,
  pending,
  busy,
  onApply,
  onRemove,
  onReset,
}: Props) {
  const perDay = activity.hours_per_day || 8;
  const [anchor, setAnchor] = useState<"start" | "finish">("start");
  const [hard, setHard] = useState(false);
  const [day, setDay] = useState("");
  const [days, setDays] = useState("");

  const anchored = anchor === "start" ? activity.early_start : activity.early_finish;
  const baselineDay = toInputDate(anchored);
  const baselineDays = toDays(activity.remaining_hours, perDay);

  // Changing activity picks up that activity's pending change, if it has one,
  // so the panel edits what is already proposed rather than silently adding a
  // second the server would refuse.
  useEffect(() => {
    if (pending) {
      setAnchor(pending.anchor);
      setHard(pending.hard);
      setDay(pending.to ?? toInputDate(anchored));
      setDays(
        pending.durationHours === null
          ? baselineDays
          : toDays(pending.durationHours, perDay),
      );
    } else {
      setHard(false);
      setDay(baselineDay);
      setDays(baselineDays);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activity.task_id]);

  useEffect(() => {
    if (!pending || pending.anchor !== anchor) setDay(toInputDate(anchored));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);

  const movedTo = day && day !== baselineDay ? day : null;
  const typed = days === "" ? null : Number(days);
  const invalid = typed !== null && (Number.isNaN(typed) || typed < 0);

  // Compared as hours, not as the text in the box: "5.0" and "5" are the same
  // duration, and comparing the strings offered to add a change that changes
  // nothing and then listed it as "5d -> 5d".
  // An activity with no duration recorded is always a change, handled apart:
  // every comparison against NaN is false, so folding it into the arithmetic
  // would silently refuse to let one be given a duration at all.
  const asHours = typed !== null && !invalid ? typed * perDay : null;
  const baselineHours = activity.remaining_hours;
  const reduration =
    asHours !== null &&
    (baselineHours === null || Math.abs(asHours - baselineHours) > 1e-6)
      ? asHours
      : null;
  const nothingToDo = movedTo === null && reduration === null;

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{pending ? "Change" : "Move or reduration"}</h2>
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
            <dt>Remaining</dt>
            <dd className="mono">
              {formatDays(activity.remaining_hours, perDay)}
            </dd>
          </div>
          <div>
            <dt>Total float</dt>
            <dd className="mono">{formatDays(activity.total_float, perDay)}</dd>
          </div>
        </dl>
        <p className="hint">Values as they stand in the imported programme.</p>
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
          if (!nothingToDo && !invalid) onApply(movedTo, anchor, hard, reduration);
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
          />
        </label>

        <label className="field">
          <span>Duration</span>
          <input
            type="number"
            min="0"
            step="0.5"
            value={days}
            onChange={(e) => setDays(e.target.value)}
            aria-label="Remaining duration in days"
          />
          <span className="muted">days</span>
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
          <button type="submit" disabled={busy || nothingToDo || invalid}>
            {busy ? "Rescheduling..." : pending ? "Update change" : "Add change"}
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
        {invalid && <p className="hint">A duration cannot be negative.</p>}
        {nothingToDo && !invalid && (
          <p className="hint">Change the date or the duration.</p>
        )}
      </form>
    </section>
  );
}
