import {
  CONSTRAINT_OPTIONS,
  REMOVE,
  isDated,
  type ConstraintType,
} from "../constraints";

/** What a change to a constraint in the change list asks for. */
export type ConstraintChange =
  | { constraint: ConstraintType | null }
  | { day: string };

interface Props {
  code: string;
  /** The constraint the change sets; null for none. */
  constraint: ConstraintType | null;
  /** The date it holds the activity to, as yyyy-mm-dd. */
  day: string | null;
  /** The activity has a constraint of its own, so taking it off is on offer. */
  canRemove: boolean;
  disabled?: boolean;
  onChange: (change: ConstraintChange) => void;
}

/**
 * Picks a change's constraint, and its date, right in the change list - so
 * each change can be adjusted where it is listed, without going back to the
 * activity.
 *
 * Clicks stay inside: the row underneath selects the activity on a click,
 * and opening a dropdown should not also do that.
 */
export function ConstraintPicker({ code, constraint, day, canRemove, disabled, onChange }: Props) {
  const options = canRemove ? [...CONSTRAINT_OPTIONS, REMOVE] : CONSTRAINT_OPTIONS;
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  return (
    <span className="constraint-picker" onClick={stop} onMouseDown={stop}>
      <select
        value={constraint ?? ""}
        disabled={disabled}
        aria-label={`Constraint for ${code}`}
        onChange={(e) => onChange({ constraint: (e.target.value || null) as ConstraintType | null })}
      >
        <option value="">No constraint</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {(constraint === null ? day !== null : isDated(constraint)) && (
        <input
          type="date"
          value={day ?? ""}
          disabled={disabled}
          aria-label={`Date for ${code}`}
          onChange={(e) => {
            if (e.target.value) onChange({ day: e.target.value });
          }}
        />
      )}
    </span>
  );
}
