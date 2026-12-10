/**
 * P6's primary constraints, as the move panel offers them.
 *
 * A date only holds in P6 if a constraint holds it: an activity with none is
 * scheduled as early as its logic and the data date allow, however its dates
 * were typed in. So "no constraint" is a real choice here, and the panel says
 * what it will do rather than pretending the date will stick.
 */

export type ConstraintType =
  | "CS_MSO"
  | "CS_MSOA"
  | "CS_MSOB"
  | "CS_MANDSTART"
  | "CS_MEO"
  | "CS_MEOA"
  | "CS_MEOB"
  | "CS_MANDFIN"
  | "CS_ALAP"
  /** Not a P6 constraint: taking the activity's existing one off. */
  | "CS_NONE";

export interface ConstraintOption {
  value: ConstraintType;
  label: string;
  /** Which end of the activity its date is about; null for one with no date. */
  side: "start" | "finish" | null;
  hint: string;
}

export const CONSTRAINT_OPTIONS: ConstraintOption[] = [
  {
    value: "CS_MSOA",
    label: "Start On or After",
    side: "start",
    hint: "Starts no earlier than this date. Logic can still push it later.",
  },
  {
    value: "CS_MSO",
    label: "Start On",
    side: "start",
    hint: "Starts on this date, in both passes - so it has no float of its own.",
  },
  {
    value: "CS_MSOB",
    label: "Start On or Before",
    side: "start",
    hint: "Does not move it. Its late start can be no later than this date, so it loses float - and goes negative if logic already puts it later.",
  },
  {
    value: "CS_MANDSTART",
    label: "Mandatory Start",
    side: "start",
    hint: "Overrides the logic: it sits on this date even if its predecessors have not finished, and float can go negative.",
  },
  {
    value: "CS_MEOA",
    label: "Finish On or After",
    side: "finish",
    hint: "Finishes no earlier than this date. Logic can still push it later.",
  },
  {
    value: "CS_MEO",
    label: "Finish On",
    side: "finish",
    hint: "Finishes on this date, in both passes - so it has no float of its own.",
  },
  {
    value: "CS_MEOB",
    label: "Finish On or Before",
    side: "finish",
    hint: "Does not move it. Its late finish can be no later than this date, so it loses float - and goes negative if logic already puts it later.",
  },
  {
    value: "CS_MANDFIN",
    label: "Mandatory Finish",
    side: "finish",
    hint: "Overrides the logic: it finishes on this date whatever its predecessors do, and float can go negative.",
  },
  {
    value: "CS_ALAP",
    label: "As Late As Possible",
    side: null,
    hint: "No date. It slides as late as its successors allow, using up its free float.",
  },
];

/** Taking an existing constraint off. Offered only where there is one. */
export const REMOVE: ConstraintOption = {
  value: "CS_NONE",
  label: "Remove constraint",
  side: null,
  hint: "Takes its constraint off. The reschedule then puts it wherever its logic and the data date allow.",
};

/**
 * The secondary constraints P6 offers beside a primary: the other limit of a
 * window - an earliest date with a latest one. Nothing else can have one.
 */
export function secondaryOptions(primary: string | null | undefined): ConstraintOption[] {
  const earliest = ["CS_MSOA", "CS_MEOA"];
  const latest = ["CS_MSOB", "CS_MEOB"];
  const allowed = earliest.includes(primary ?? "") ? latest : latest.includes(primary ?? "") ? earliest : [];
  return CONSTRAINT_OPTIONS.filter((o) => allowed.includes(o.value));
}

/** What happens to a date asked for with no constraint. */
export const NO_CONSTRAINT_HINT =
  "No constraint, so the date will not stick: like F9 in P6, the reschedule puts it straight back where its logic and the data date allow. Pick a constraint to hold it.";

/** Said wherever a date can be picked. */
export const DATA_DATE_HINT =
  "Nothing is scheduled before the data date, whatever the constraint. A mandatory date before it shows as negative float instead.";

const BY_VALUE = new Map([...CONSTRAINT_OPTIONS, REMOVE].map((o) => [o.value, o]));

export function constraintLabel(value: string | null | undefined): string {
  if (!value) return "No constraint";
  return BY_VALUE.get(value as ConstraintType)?.label ?? value;
}

export function constraintSide(value: ConstraintType | null): "start" | "finish" | null {
  return value ? (BY_VALUE.get(value)?.side ?? null) : null;
}

/** Whether a constraint holds a date - as late as possible and removal do not. */
export const isDated = (value: ConstraintType | null): boolean =>
  value !== null && value !== "CS_ALAP" && value !== "CS_NONE";

export const isMandatory = (value: ConstraintType | null) =>
  value === "CS_MANDSTART" || value === "CS_MANDFIN";

/** The constraint a drag on a bar sets: on or after, at the end being dragged. */
export const dragConstraint = (anchor: "start" | "finish"): ConstraintType =>
  anchor === "start" ? "CS_MSOA" : "CS_MEOA";
