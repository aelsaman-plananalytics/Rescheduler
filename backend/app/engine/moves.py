"""What-if changes: what the user proposes before the programme is re-run.

A move never edits the programme it is given. The baseline schedule has to stay
available to diff against, and an in-place edit would quietly make the "before"
side of every comparison the same object as the "after" side.

Dragging an activity to a date is expressed the way a planner would express it
in P6 itself - as a constraint on that activity. `CS_MSOA` (start on or after)
is the default because it bends around the logic rather than breaking it. A
hard `CS_MANDSTART` is a legitimate thing to want and is one argument away, but
it overrides logic and can drive the programme negative, so it is not what an
unqualified drag should mean.

Several moves apply together, in one pass. Applying them one at a time and
rescheduling between each would be a different question - and the wrong one,
since a change event is a set of things that happen, not a sequence of
reschedules.
"""

from dataclasses import dataclass, replace
from datetime import datetime

from app.engine.calendars import WorkCalendar, build_work_calendars
from app.parsing.model import Activity, Programme

__all__ = ["DateMove", "MoveResult", "Replaced", "apply_move", "apply_moves"]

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
class Replaced:
    """A constraint a move displaced. Never dropped silently."""

    task_id: str
    task_code: str
    constraint: str
    date: datetime


@dataclass(frozen=True)
class MoveResult:
    """The changed programme, and what the changes displaced getting there."""

    programme: Programme
    moves: tuple[DateMove, ...]
    replaced: tuple[Replaced, ...] = ()

    @property
    def replaced_anything(self) -> bool:
        return bool(self.replaced)


def apply_move(programme: Programme, move: DateMove) -> MoveResult:
    """One move. A convenience over apply_moves, which is the real operation."""
    return apply_moves(programme, [move])


def apply_moves(programme: Programme, moves) -> MoveResult:
    """Return a copy of `programme` with every move applied.

    Only the activities named are rebuilt; everything else is shared, because
    nothing in the pass mutates what it reads. The original programme is
    untouched and can still be scheduled as the baseline.
    """
    moves = tuple(moves)
    _check(programme, moves)
    if not moves:
        return MoveResult(programme=programme, moves=())

    calendars = build_work_calendars(programme.calendars)
    activities = dict(programme.activities)
    replaced: list[Replaced] = []

    for move in moves:
        target: Activity = activities[move.task_id]
        if target.cstr_type and target.cstr_date:
            replaced.append(
                Replaced(
                    task_id=target.task_id,
                    task_code=target.task_code,
                    constraint=target.cstr_type,
                    date=target.cstr_date,
                )
            )
        activities[move.task_id] = replace(
            target,
            cstr_type=move.constraint_type,
            cstr_date=_constraint_date(programme, calendars, target, move),
        )

    return MoveResult(
        programme=replace(programme, activities=activities),
        moves=moves,
        replaced=tuple(replaced),
    )


def _check(programme: Programme, moves) -> None:
    seen: set[str] = set()
    for move in moves:
        if move.task_id not in programme.activities:
            raise KeyError(f"no activity {move.task_id!r} in this programme")
        if move.anchor not in ("start", "finish"):
            raise ValueError(f"anchor must be 'start' or 'finish', not {move.anchor!r}")
        if move.task_id in seen:
            # Two dates for one activity is not a change set, it is a mistake.
            # Silently keeping the last would hide which one was dropped.
            raise ValueError(
                f"{programme.activities[move.task_id].task_code} is moved twice; "
                "change the existing move rather than adding another"
            )
        seen.add(move.task_id)


def _constraint_date(
    programme: Programme,
    calendars: dict[str, WorkCalendar],
    target: Activity,
    move: DateMove,
) -> datetime:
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
    calendar = calendars.get(clndr_id)
    if calendar is None:
        return move.to
    if move.anchor == "start":
        return calendar.next_working_start(move.to)
    return calendar.previous_working_finish(move.to)
