"""A what-if move: the change the user makes before the programme is re-run.

A move never edits the programme it is given. The baseline schedule has to stay
available to diff against, and an in-place edit would quietly make the "before"
side of every comparison the same object as the "after" side.

Dragging an activity to a date is expressed the way a planner would express it
in P6 itself - as a constraint on that activity. `CS_MSOA` (start on or after)
is the default because it bends around the logic rather than breaking it. A
hard `CS_MANDSTART` is a legitimate thing to want and is one argument away, but
it overrides logic and can drive the programme negative, so it is not what an
unqualified drag should mean.
"""

from dataclasses import dataclass, replace
from datetime import datetime

from app.engine.calendars import build_work_calendars
from app.parsing.model import Activity, Programme

__all__ = ["DateMove", "MoveResult", "apply_move"]

_START_CONSTRAINT = "CS_MSOA"
_FINISH_CONSTRAINT = "CS_MEOA"


@dataclass(frozen=True)
class DateMove:
    """Drag one activity to a date.

    anchor says which end of the bar was dragged: "start" writes a start
    constraint, "finish" a finish constraint. constraint overrides the type
    written, for a caller that wants a mandatory date instead of a soft one.
    """

    task_id: str
    to: datetime
    anchor: str = "start"
    constraint: str | None = None
    snap_to_working_time: bool = True

    @property
    def constraint_type(self) -> str:
        if self.constraint:
            return self.constraint
        return _START_CONSTRAINT if self.anchor == "start" else _FINISH_CONSTRAINT


@dataclass(frozen=True)
class MoveResult:
    """The moved programme, and what the move displaced getting there."""

    programme: Programme
    move: DateMove
    replaced_constraint: tuple[str, datetime] | None = None

    @property
    def replaced_anything(self) -> bool:
        return self.replaced_constraint is not None


def apply_move(programme: Programme, move: DateMove) -> MoveResult:
    """Return a copy of `programme` with the move applied.

    Only the one activity is rebuilt; everything else is shared, because
    nothing in the pass mutates what it reads. The original programme is
    untouched and can still be scheduled as the baseline.
    """
    if move.task_id not in programme.activities:
        raise KeyError(f"no activity {move.task_id!r} in this programme")
    if move.anchor not in ("start", "finish"):
        raise ValueError(f"anchor must be 'start' or 'finish', not {move.anchor!r}")

    target: Activity = programme.activities[move.task_id]
    displaced = (
        (target.cstr_type, target.cstr_date)
        if target.cstr_type and target.cstr_date
        else None
    )

    moved = replace(
        target,
        cstr_type=move.constraint_type,
        cstr_date=_constraint_date(programme, target, move),
    )
    activities = dict(programme.activities)
    activities[move.task_id] = moved

    return MoveResult(
        programme=replace(programme, activities=activities),
        move=move,
        replaced_constraint=displaced,
    )


def _constraint_date(programme: Programme, target: Activity, move: DateMove) -> datetime:
    """Turn "dropped on this day" into a constraint the pass can honour.

    The scheduler takes a constraint date exactly as written, time of day
    included - that is what makes the eleven `CS_MEOA` milestones in Programme A come
    out right, and it must not change. But a user dropping a bar picks a day,
    not an instant, and a constraint at midnight on a Sunday would hold an
    activity to a moment no work can happen in.

    So the gesture is resolved here, where a move is interpreted, rather than
    in the pass: forwards to the first working instant for a start, back to the
    last one for a finish. A caller that means a precise datetime - a
    constraint read from another file, say - turns this off.

    This is a decision about what a drag means, not a claim about what P6 does
    with a constraint date in non-working time. That is unverified.
    """
    if not move.snap_to_working_time:
        return move.to
    clndr_id = target.clndr_id or programme.project.clndr_id
    calendar = build_work_calendars(programme.calendars).get(clndr_id)
    if calendar is None:
        return move.to
    if move.anchor == "start":
        return calendar.next_working_start(move.to)
    return calendar.previous_working_finish(move.to)
