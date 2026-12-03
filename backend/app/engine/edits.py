"""What-if changes: what the user proposes before the programme is re-run.

An edit never touches the programme it is given. The baseline schedule has to
stay available to diff against, and an in-place change would quietly make the
"before" side of every comparison the same object as the "after" side.

An edit can move an activity, change how long it takes, or both. Moving it is
expressed the way a planner would express it in P6 itself - as a constraint on
that activity. `CS_MSOA` (start on or after) is the default because it bends
around the logic rather than breaking it. A hard `CS_MANDSTART` is a legitimate
thing to want and is one argument away, but it overrides logic and can drive
the programme negative, so it is not what an unqualified drag should mean.

Several edits apply together, in one pass. Applying them one at a time and
rescheduling between each would be a different question - and the wrong one,
since a change event is a set of things that happen, not a sequence of
reschedules.
"""

from dataclasses import dataclass, replace
from datetime import datetime

from app.engine.calendars import WorkCalendar, build_work_calendars
from app.parsing.model import Activity, Programme

__all__ = ["Edit", "EditResult", "Replaced", "apply_edit", "apply_edits"]

_START_CONSTRAINT = "CS_MSOA"
_FINISH_CONSTRAINT = "CS_MEOA"


@dataclass(frozen=True)
class Edit:
    """One proposed change to one activity.

    `to` drags it to a date; `duration_hours` changes how much work is left.
    Either may be given on its own, or both together - shortening an activity
    and pulling it forward is one change to the programme, not two.
    """

    task_id: str
    to: datetime | None = None
    anchor: str = "start"
    constraint: str | None = None
    duration_hours: float | None = None
    snap_to_working_time: bool = True

    @property
    def moves(self) -> bool:
        return self.to is not None

    @property
    def redurations(self) -> bool:
        return self.duration_hours is not None

    @property
    def constraint_type(self) -> str:
        if self.constraint:
            return self.constraint
        return _START_CONSTRAINT if self.anchor == "start" else _FINISH_CONSTRAINT


@dataclass(frozen=True)
class Replaced:
    """A constraint an edit displaced. Never dropped silently."""

    task_id: str
    task_code: str
    constraint: str
    date: datetime


@dataclass(frozen=True)
class EditResult:
    """The changed programme, and what the edits displaced getting there."""

    programme: Programme
    edits: tuple[Edit, ...]
    replaced: tuple[Replaced, ...] = ()

    @property
    def replaced_anything(self) -> bool:
        return bool(self.replaced)


def apply_edit(programme: Programme, edit: Edit) -> EditResult:
    """One edit. A convenience over apply_edits, which is the real operation."""
    return apply_edits(programme, [edit])


def apply_edits(programme: Programme, edits) -> EditResult:
    """Return a copy of `programme` with every edit applied.

    Only the activities named are rebuilt; everything else is shared, because
    nothing in the pass mutates what it reads. The original programme is
    untouched and can still be scheduled as the baseline.
    """
    edits = tuple(edits)
    _check(programme, edits)
    if not edits:
        return EditResult(programme=programme, edits=())

    calendars = build_work_calendars(programme.calendars)
    activities = dict(programme.activities)
    replaced: list[Replaced] = []

    for edit in edits:
        target: Activity = activities[edit.task_id]
        fields: dict = {}

        if edit.moves:
            if target.cstr_type and target.cstr_date:
                replaced.append(
                    Replaced(
                        task_id=target.task_id,
                        task_code=target.task_code,
                        constraint=target.cstr_type,
                        date=target.cstr_date,
                    )
                )
            fields["cstr_type"] = edit.constraint_type
            fields["cstr_date"] = _constraint_date(programme, calendars, target, edit)

        if edit.redurations:
            fields["remain_drtn_hr_cnt"] = edit.duration_hours
            # P6 keeps the original duration in step on work that has not
            # started; once it has, the original is history and only the
            # remainder is a scheduling input.
            if not target.is_started:
                fields["target_drtn_hr_cnt"] = edit.duration_hours

        activities[edit.task_id] = replace(target, **fields)

    return EditResult(
        programme=replace(programme, activities=activities),
        edits=edits,
        replaced=tuple(replaced),
    )


def _check(programme: Programme, edits) -> None:
    seen: set[str] = set()
    for edit in edits:
        if edit.task_id not in programme.activities:
            raise KeyError(f"no activity {edit.task_id!r} in this programme")
        if not edit.moves and not edit.redurations:
            raise ValueError(
                f"the edit to {programme.activities[edit.task_id].task_code} "
                "changes nothing: it needs a date, a duration, or both"
            )
        if edit.anchor not in ("start", "finish"):
            raise ValueError(f"anchor must be 'start' or 'finish', not {edit.anchor!r}")
        if edit.duration_hours is not None and edit.duration_hours < 0:
            raise ValueError("a duration cannot be negative")
        if edit.task_id in seen:
            # Two edits for one activity is not a change set, it is a mistake.
            # Silently keeping the last would hide which one was dropped.
            raise ValueError(
                f"{programme.activities[edit.task_id].task_code} is edited twice; "
                "change the existing edit rather than adding another"
            )
        seen.add(edit.task_id)


def _constraint_date(
    programme: Programme,
    calendars: dict[str, WorkCalendar],
    target: Activity,
    edit: Edit,
) -> datetime:
    """Turn "dropped on this day" into a constraint the pass can honour.

    The scheduler takes a constraint date exactly as written, time of day
    included - that is what makes the eleven `CS_MEOA` milestones in Programme A come
    out right, and it must not change. But a user dropping a bar picks a day,
    not an instant, and a constraint at midnight on a Sunday would hold an
    activity to a moment no work can happen in.

    So the gesture is resolved here, where an edit is interpreted, rather than
    in the pass: forwards to the first working instant for a start, back to the
    last one for a finish. A caller that means a precise datetime - a
    constraint read from another file, say - turns this off.

    This is a decision about what a drag means, not a claim about what P6 does
    with a constraint date in non-working time. That is unverified.
    """
    assert edit.to is not None
    if not edit.snap_to_working_time:
        return edit.to
    clndr_id = target.clndr_id or programme.project.clndr_id
    calendar = calendars.get(clndr_id)
    if calendar is None:
        return edit.to
    if edit.anchor == "start":
        return calendar.next_working_start(edit.to)
    return calendar.previous_working_finish(edit.to)
