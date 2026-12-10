import { useEffect, useState } from "react";

import {
  CONSTRAINT_OPTIONS,
  DATA_DATE_HINT,
  NO_CONSTRAINT_HINT,
  REMOVE,
  constraintLabel,
  constraintSide,
  isDated,
  secondaryOptions,
  type ConstraintType,
} from "../constraints";
import { formatDateTime, toInputDate } from "../format";
import type { Activity, PendingEdit } from "../types";

/** A change to the secondary constraint: set, or taken off with "CS_NONE". */
export interface Secondary {
  constraint2: ConstraintType;
  day2: string | null;
}

interface Props {
  activity: Activity;
  pending: PendingEdit | undefined;
  busy: boolean;
  onApply: (
    day: string | null,
    anchor: "start" | "finish",
    constraint: ConstraintType | null,
    durationHours: number | null,
    secondary?: Secondary,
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
 *
 * A date is asked for the way P6 would take it: with a constraint to hold it,
 * or with none - in which case the reschedule puts the activity back where
 * its logic and the data date allow, and the panel says so before it happens.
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
  const [constraint, setConstraint] = useState<ConstraintType | null>(null);
  // Which end a date with no constraint is about. A constraint decides it.
  const [end, setEnd] = useState<"start" | "finish">("start");
  const [day, setDay] = useState("");
  const [days, setDays] = useState("");
  // The secondary as it will stand: the pending change's, else the
  // activity's own. Null is none.
  const [secondary, setSecondary] = useState<ConstraintType | null>(null);
  const [day2, setDay2] = useState("");

  const anchor = constraintSide(constraint) ?? end;
  const needsDate = constraint === null || isDated(constraint);
  // Taking a constraint off is only on offer where there is one to take off.
  const options = activity.constraint ? [...CONSTRAINT_OPTIONS, REMOVE] : CONSTRAINT_OPTIONS;
  const anchored = anchor === "start" ? activity.early_start : activity.early_finish;
  const baselineDay = toInputDate(anchored);
  const baselineDays = toDays(activity.remaining_hours, perDay);

  // Changing activity picks up that activity's pending change, if it has one,
  // so the panel edits what is already proposed rather than silently adding a
  // second the server would refuse.
  useEffect(() => {
    if (pending) {
      setConstraint(pending.constraint);
      setEnd(pending.anchor);
      setDay(
        pending.to ??
          toInputDate(pending.anchor === "start" ? activity.early_start : activity.early_finish),
      );
      setDays(
        pending.durationHours === null
          ? baselineDays
          : toDays(pending.durationHours, perDay),
      );
    } else {
      setConstraint(null);
      setEnd("start");
      setDay(toInputDate(activity.early_start));
      setDays(baselineDays);
    }
    const ownSecondary = (activity.constraint2 ?? null) as ConstraintType | null;
    if (pending?.constraint2 !== undefined) {
      setSecondary(pending.constraint2 === "CS_NONE" ? null : pending.constraint2);
      setDay2(pending.to2 ?? "");
    } else {
      setSecondary(ownSecondary);
      setDay2(toInputDate(activity.constraint_date2 ?? null));
    }
    // The pending change can also be edited from the change list, so the
    // panel follows it there too rather than offering a stale copy to save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activity.task_id,
    pending?.constraint,
    pending?.to,
    pending?.anchor,
    pending?.durationHours,
    pending?.constraint2,
    pending?.to2,
  ]);

  // Switching ends starts the date again from that end, unless the pending
  // change is already about it.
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

  // A constraint is a change even on today's date - it is what holds it.
  // Without one, only a different date or duration is.
  const dateTo = constraint ? (needsDate ? day || null : null) : movedTo;
  const missingDate = constraint !== null && needsDate && !day;
  const option = options.find((o) => o.value === constraint);

  // The secondary is offered beside the primary the activity will have: the
  // one picked, or with none picked, its own - which a date alone leaves.
  const primary =
    constraint === "CS_NONE" ? null : (constraint ?? (activity.constraint as ConstraintType | null));
  const secondaries = secondaryOptions(primary);
  const ownSecondary = (activity.constraint2 ?? null) as ConstraintType | null;
  const ownDay2 = toInputDate(activity.constraint_date2 ?? null);
  // A secondary the new primary cannot have comes off with it.
  const effectiveSecondary =
    secondary && secondaries.some((o) => o.value === secondary) ? secondary : null;
  const secondaryChanged =
    effectiveSecondary !== ownSecondary || (effectiveSecondary !== null && day2 !== ownDay2);
  const secondaryEdit: Secondary | undefined = secondaryChanged
    ? effectiveSecondary
      ? { constraint2: effectiveSecondary, day2: day2 || null }
      : ownSecondary
        ? { constraint2: "CS_NONE", day2: null }
        : undefined
    : undefined;
  const missingDay2 = effectiveSecondary !== null && !day2;
  const nothingToDo =
    constraint === null && movedTo === null && reduration === null && !secondaryEdit;

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>{pending ? "Change" : "Move or reduration"}</h2>
        <button className="link" onClick={onReset}>
          Clear
        </button>
      </header>

      <div className="selected-activity">
        <p className="hint">
          Changing <span className="mono">{activity.task_code}</span>, from its values in the
          imported programme.
        </p>
        {activity.constraint && (
          <p className="note">
            Already constrained: {constraintLabel(activity.constraint)}
            {activity.constraint_date ? ` on ${formatDateTime(activity.constraint_date)}` : ""}.
            Setting a constraint replaces it; a date with none leaves it in place.
          </p>
        )}
        {activity.constraint2 && (
          <p className="note">
            Secondary: {constraintLabel(activity.constraint2)}
            {activity.constraint_date2 ? ` on ${formatDateTime(activity.constraint_date2)}` : ""}.
          </p>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!nothingToDo && !invalid && !missingDate && !missingDay2) {
            onApply(dateTo, anchor, constraint, reduration, secondaryEdit);
          }
        }}
      >
        <label className="field">
          <span>Constraint</span>
          <select
            value={constraint ?? ""}
            onChange={(e) => setConstraint((e.target.value || null) as ConstraintType | null)}
            aria-label="Constraint"
          >
            <option value="">None</option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        {constraint === null && (
          <fieldset>
            <legend>Date for the</legend>
            <label>
              <input
                type="radio"
                checked={end === "start"}
                onChange={() => setEnd("start")}
              />
              Start
            </label>
            <label>
              <input
                type="radio"
                checked={end === "finish"}
                onChange={() => setEnd("finish")}
              />
              Finish
            </label>
          </fieldset>
        )}

        {needsDate && (
          <label className="field">
            <span>{anchor === "start" ? "Start" : "Finish"}</span>
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              aria-label={anchor === "start" ? "Start date" : "Finish date"}
            />
          </label>
        )}

        {secondaries.length > 0 && (
          <div className="secondary">
            <label className="field">
              <span>Secondary</span>
              <select
                value={effectiveSecondary ?? ""}
                onChange={(e) => {
                  const next = (e.target.value || null) as ConstraintType | null;
                  setSecondary(next);
                  if (next && !day2) {
                    setDay2(
                      toInputDate(
                        constraintSide(next) === "start" ? activity.early_start : activity.early_finish,
                      ),
                    );
                  }
                }}
                aria-label="Secondary constraint"
              >
                <option value="">None</option>
                {secondaries.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            {effectiveSecondary && (
              <label className="field">
                <span>{constraintSide(effectiveSecondary) === "start" ? "Start" : "Finish"}</span>
                <input
                  type="date"
                  value={day2}
                  onChange={(e) => setDay2(e.target.value)}
                  aria-label="Secondary constraint date"
                />
              </label>
            )}
          </div>
        )}
        {ownSecondary && secondaries.length === 0 && constraint !== null && (
          <p className="hint">
            Its secondary constraint, {constraintLabel(ownSecondary)}, comes off with this one: a
            secondary is the other limit of a window, so only an on-or-after or on-or-before
            constraint can have one.
          </p>
        )}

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

        <p className="hint">{option ? option.hint : NO_CONSTRAINT_HINT}</p>
        {needsDate && <p className="hint">{DATA_DATE_HINT}</p>}

        <div className="actions">
          <button
            type="submit"
            disabled={busy || nothingToDo || invalid || missingDate || missingDay2}
          >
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
        {missingDate && <p className="hint">Pick the date this constraint holds it to.</p>}
        {nothingToDo && !invalid && (
          <p className="hint">Change the date, the duration or the constraint.</p>
        )}
      </form>
    </section>
  );
}
