"""What-if changes: what the user proposes before the programme is re-run.

An edit never touches the programme it is given. The baseline schedule has to
stay available to diff against, and an in-place change would quietly make the
"before" side of every comparison the same object as the "after" side.

An edit can move an activity, change how long it takes, or both - and it
behaves the way the same change would in P6.

**A date only sticks if a constraint holds it.** In P6, typing a new start on
an activity that has not started and pressing F9 puts it straight back where
its logic and the data date allow: an unconstrained activity is always
scheduled as early as it can be. So a move with no constraint changes nothing
in the programme. It is still recorded, as `PulledBack`, so the report can say
where the activity went and why rather than silently ignore what was asked.

To make a date hold, the edit names a constraint - any of P6's primary ones.
The soft ones bend around the logic; the hard ones (`CS_MANDSTART`,
`CS_MANDFIN`) override it and can drive float negative. As late as possible
takes no date at all. Setting a constraint replaces the activity's existing
primary constraint, and that is reported (`Replaced`), never dropped silently.
`CS_NONE` takes the primary constraint off, and the reschedule then puts the
activity wherever its logic and the data date allow.

A secondary constraint is set the same way, alongside the primary. As P6
allows it, it is only one of the four "on or before / on or after" kinds, and
only paired with a primary of the other direction - an earliest date with a
latest one - so that together they make a window. A primary changed to
something that can no longer have a secondary takes the secondary off, and
that is reported too.

Several edits apply together, in one pass. Applying them one at a time and
rescheduling between each would be a different question - and the wrong one,
since a change event is a set of things that happen, not a sequence of
reschedules.
"""

import math

from dataclasses import dataclass, replace
from datetime import datetime

from app.engine.calendars import WorkCalendar, build_work_calendars
from app.parsing.model import Activity, Programme, Relationship

__all__ = [
    "CONSTRAINTS",
    "CONSTRAINT_LABELS",
    "REMOVE",
    "SECONDARY_CONSTRAINTS",
    "secondary_allowed",
    "Edit",
    "EditResult",
    "LinkEdit",
    "PulledBack",
    "Replaced",
    "apply_edit",
    "apply_edits",
]

_LINK_TYPES = ("PR_FS", "PR_SS", "PR_FF", "PR_SF")
# P6's primary constraints, by the end of the activity their date is about.
_START_CONSTRAINTS = ("CS_MSO", "CS_MSOA", "CS_MSOB", "CS_MANDSTART")
_FINISH_CONSTRAINTS = ("CS_MEO", "CS_MEOA", "CS_MEOB", "CS_MANDFIN")
ALAP = "CS_ALAP"
CONSTRAINTS = _START_CONSTRAINTS + _FINISH_CONSTRAINTS + (ALAP,)
# Not a P6 constraint: what an edit says to take the existing one off.
REMOVE = "CS_NONE"
# A secondary constraint is a limit the other way from the primary: an
# earliest date paired with a latest one.
_EARLIEST = ("CS_MSOA", "CS_MEOA")
_LATEST = ("CS_MSOB", "CS_MEOB")
SECONDARY_CONSTRAINTS = _EARLIEST + _LATEST


def secondary_allowed(primary: str | None) -> tuple[str, ...]:
    """The secondary constraints P6 offers beside a given primary."""
    if primary in _EARLIEST:
        return _LATEST
    if primary in _LATEST:
        return _EARLIEST
    return ()
# What P6 calls each one on screen.
CONSTRAINT_LABELS = {
    "CS_MSO": "Start On",
    "CS_MSOA": "Start On or After",
    "CS_MSOB": "Start On or Before",
    "CS_MANDSTART": "Mandatory Start",
    "CS_MEO": "Finish On",
    "CS_MEOA": "Finish On or After",
    "CS_MEOB": "Finish On or Before",
    "CS_MANDFIN": "Mandatory Finish",
    ALAP: "As Late As Possible",
}


@dataclass(frozen=True)
class Edit:
    """One proposed change to one activity.

    `to` is the date asked for and `constraint` what holds it there;
    `duration_hours` changes how much work is left. A date with no constraint
    is pulled back, as P6 would (see the module docstring). As late as
    possible is a constraint with no date. Any of these may be combined with
    a new duration - shortening an activity and pulling it forward is one
    change to the programme, not two.
    """

    task_id: str
    to: datetime | None = None
    anchor: str = "start"
    constraint: str | None = None
    duration_hours: float | None = None
    snap_to_working_time: bool = True
    # The secondary constraint and its date. Its end of the activity follows
    # from its kind, so it needs no anchor of its own.
    constraint2: str | None = None
    to2: datetime | None = None

    @property
    def constrains_secondary(self) -> bool:
        return self.constraint2 is not None

    @property
    def moves(self) -> bool:
        return self.to is not None

    @property
    def redurations(self) -> bool:
        return self.duration_hours is not None

    @property
    def constrains(self) -> bool:
        return self.constraint is not None


@dataclass(frozen=True)
class LinkEdit:
    """Adding or cutting one relationship.

    A link has two ends, so unlike an activity edit it is not keyed by a
    single task. Its identity is the predecessor, the successor and the type
    together: P6 allows a pair to carry two relationships of different types -
    the FS-and-FF ladder - and Programme A has five such pairs.
    """

    pred_task_id: str
    task_id: str
    action: str = "add"
    pred_type: str = "PR_FS"
    lag_hr_cnt: float = 0.0

    @property
    def key(self) -> tuple[str, str, str]:
        return (self.pred_task_id, self.task_id, self.pred_type)

    @property
    def adds(self) -> bool:
        return self.action == "add"


@dataclass(frozen=True)
class Replaced:
    """A constraint an edit displaced. Never dropped silently."""

    task_id: str
    task_code: str
    constraint: str
    # None for as late as possible, which has no date.
    date: datetime | None
    secondary: bool = False


@dataclass(frozen=True)
class PulledBack:
    """A date asked for with no constraint to hold it, so not applied."""

    task_id: str
    task_code: str
    anchor: str
    asked: datetime


@dataclass(frozen=True)
class EditResult:
    """The changed programme, and what the edits displaced getting there."""

    programme: Programme
    edits: tuple[Edit, ...]
    links: tuple[LinkEdit, ...] = ()
    replaced: tuple[Replaced, ...] = ()
    pulled_back: tuple[PulledBack, ...] = ()

    @property
    def replaced_anything(self) -> bool:
        return bool(self.replaced)


def apply_edit(programme: Programme, edit: Edit) -> EditResult:
    """One edit. A convenience over apply_edits, which is the real operation."""
    return apply_edits(programme, [edit])


def apply_edits(programme: Programme, edits=(), links=()) -> EditResult:
    """Return a copy of `programme` with every edit and link change applied.

    Only the activities named are rebuilt and the relationship list is rebuilt
    once; everything else is shared, because nothing in the pass mutates what
    it reads. The original programme is untouched and can still be scheduled
    as the baseline.

    A link change can make the network cyclic. That is not caught here - the
    scheduler refuses a cyclic network and names the loop, which it can do
    because it has the whole network in front of it.
    """
    edits = tuple(edits)
    links = tuple(links)
    _check(programme, edits)
    _check_links(programme, links)
    if not edits and not links:
        return EditResult(programme=programme, edits=())

    calendars = build_work_calendars(programme.calendars)
    activities = dict(programme.activities)
    replaced: list[Replaced] = []
    pulled_back: list[PulledBack] = []

    for edit in edits:
        target: Activity = activities[edit.task_id]
        fields: dict = {}

        if edit.constrains:
            if target.cstr_type:
                replaced.append(
                    Replaced(
                        task_id=target.task_id,
                        task_code=target.task_code,
                        constraint=target.cstr_type,
                        date=target.cstr_date,
                    )
                )
            if edit.constraint == REMOVE:
                fields["cstr_type"] = None
                fields["cstr_date"] = None
            else:
                fields["cstr_type"] = edit.constraint
                fields["cstr_date"] = (
                    None
                    if edit.constraint == ALAP
                    else _constraint_date(programme, calendars, target, edit)
                )
        elif edit.moves:
            # Nothing holds the date, so the programme is left as it is and
            # the pass puts the activity where logic and the data date say.
            pulled_back.append(
                PulledBack(
                    task_id=target.task_id,
                    task_code=target.task_code,
                    anchor=edit.anchor,
                    # As a working instant, the way a constraint would have
                    # held it, so the report shows a time work could happen.
                    asked=_constraint_date(programme, calendars, target, edit),
                )
            )

        # The secondary: set, taken off, or no longer possible beside a primary
        # this edit has just changed. One read from the file is left alone
        # unless the edit touches the constraints - P6 put it there.
        primary = fields.get("cstr_type", target.cstr_type)
        if edit.constrains_secondary or (
            edit.constrains
            and target.cstr_type2
            and target.cstr_type2 not in secondary_allowed(primary)
        ):
            if target.cstr_type2:
                replaced.append(
                    Replaced(
                        task_id=target.task_id,
                        task_code=target.task_code,
                        constraint=target.cstr_type2,
                        date=target.cstr_date2,
                        secondary=True,
                    )
                )
            if edit.constraint2 in SECONDARY_CONSTRAINTS:
                fields["cstr_type2"] = edit.constraint2
                fields["cstr_date2"] = _snap(
                    programme, calendars, target, edit.to2, _side(edit.constraint2),
                    edit.snap_to_working_time,
                )
            else:
                fields["cstr_type2"] = None
                fields["cstr_date2"] = None

        if edit.redurations:
            fields["remain_drtn_hr_cnt"] = edit.duration_hours
            # P6 keeps the original duration in step on work that has not
            # started; once it has, the original is history and only the
            # remainder is a scheduling input.
            if not target.is_started:
                fields["target_drtn_hr_cnt"] = edit.duration_hours

        activities[edit.task_id] = replace(target, **fields)

    return EditResult(
        programme=replace(
            programme,
            activities=activities,
            relationships=_relationships(programme, links),
        ),
        edits=edits,
        links=links,
        replaced=tuple(replaced),
        pulled_back=tuple(pulled_back),
    )


def _relationships(programme: Programme, links) -> list[Relationship]:
    if not links:
        return programme.relationships
    cut = {link.key for link in links if not link.adds}
    kept = [
        r
        for r in programme.relationships
        if (r.pred_task_id, r.task_id, r.pred_type) not in cut
    ]
    proj_id = programme.project.proj_id
    kept.extend(
        Relationship(
            task_id=link.task_id,
            pred_task_id=link.pred_task_id,
            pred_type=link.pred_type,
            lag_hr_cnt=link.lag_hr_cnt,
            proj_id=proj_id,
            pred_proj_id=proj_id,
        )
        for link in links
        if link.adds
    )
    return kept


def _check_links(programme: Programme, links) -> None:
    existing = {
        (r.pred_task_id, r.task_id, r.pred_type) for r in programme.relationships
    }
    seen: set[tuple[str, str, str]] = set()

    for link in links:
        for task_id in (link.pred_task_id, link.task_id):
            if task_id not in programme.activities:
                raise KeyError(f"no activity {task_id!r} in this programme")
        if link.action not in ("add", "remove"):
            raise ValueError(f"a link is added or removed, not {link.action!r}")
        if link.pred_type not in _LINK_TYPES:
            raise ValueError(f"{link.pred_type!r} is not a relationship type")
        if link.pred_task_id == link.task_id:
            raise ValueError(
                f"{programme.activities[link.task_id].task_code} cannot depend "
                "on itself"
            )
        if link.key in seen:
            raise ValueError("the same link is changed twice in one set")
        seen.add(link.key)

        codes = (
            programme.activities[link.pred_task_id].task_code,
            programme.activities[link.task_id].task_code,
        )
        if link.adds and link.key in existing:
            raise ValueError(
                f"{codes[0]} already drives {codes[1]} with a "
                f"{link.pred_type[3:]} link"
            )
        if not link.adds and link.key not in existing:
            raise ValueError(
                f"there is no {link.pred_type[3:]} link from {codes[0]} to {codes[1]}"
            )


def _check(programme: Programme, edits) -> None:
    seen: set[str] = set()
    for edit in edits:
        if edit.task_id not in programme.activities:
            raise KeyError(f"no activity {edit.task_id!r} in this programme")
        code = programme.activities[edit.task_id].task_code
        if (
            not edit.moves
            and not edit.redurations
            and not edit.constrains
            and not edit.constrains_secondary
        ):
            raise ValueError(
                f"the edit to {code} changes nothing: it needs a date, a "
                "constraint, a duration, or a combination"
            )
        _check_secondary(programme.activities[edit.task_id], edit, code)
        if edit.anchor not in ("start", "finish"):
            raise ValueError(f"anchor must be 'start' or 'finish', not {edit.anchor!r}")
        if edit.duration_hours is not None:
            if not math.isfinite(edit.duration_hours):
                raise ValueError("a duration must be a number of hours")
            if edit.duration_hours < 0:
                raise ValueError("a duration cannot be negative")
        if edit.constraint == REMOVE:
            if edit.moves:
                raise ValueError(
                    f"taking the constraint off {code} takes no date - the "
                    "reschedule decides where it goes"
                )
        elif edit.constraint is not None:
            if edit.constraint not in CONSTRAINTS:
                raise ValueError(
                    f"{edit.constraint!r} is not a P6 constraint; use one of "
                    f"{', '.join(CONSTRAINTS)}"
                )
            if edit.constraint == ALAP:
                if edit.moves:
                    raise ValueError(
                        f"as late as possible takes no date - {code} goes as "
                        "late as its successors allow"
                    )
            else:
                if not edit.moves:
                    raise ValueError(f"a {edit.constraint} constraint on {code} needs a date")
                allowed = _START_CONSTRAINTS if edit.anchor == "start" else _FINISH_CONSTRAINTS
                if edit.constraint not in allowed:
                    raise ValueError(
                        f"{edit.constraint!r} is not a {edit.anchor} constraint; "
                        f"use one of {', '.join(allowed)}"
                    )
        if edit.task_id in seen:
            # Two edits for one activity is not a change set, it is a mistake.
            # Silently keeping the last would hide which one was dropped.
            raise ValueError(
                f"{programme.activities[edit.task_id].task_code} is edited twice; "
                "change the existing edit rather than adding another"
            )
        seen.add(edit.task_id)


def _check_secondary(target: Activity, edit: Edit, code: str) -> None:
    if edit.to2 is not None and edit.constraint2 is None:
        raise ValueError(f"a secondary date on {code} needs a secondary constraint")
    if edit.constraint2 is None or edit.constraint2 == REMOVE:
        if edit.to2 is not None:
            raise ValueError(f"taking the secondary constraint off {code} takes no date")
        return
    if edit.constraint2 not in SECONDARY_CONSTRAINTS:
        raise ValueError(
            f"{edit.constraint2!r} cannot be a secondary constraint; use one of "
            f"{', '.join(SECONDARY_CONSTRAINTS)}"
        )
    if edit.to2 is None:
        raise ValueError(f"a secondary {edit.constraint2} constraint on {code} needs a date")
    primary = (
        None
        if edit.constraint == REMOVE
        else edit.constraint
        if edit.constraint is not None
        else target.cstr_type
    )
    allowed = secondary_allowed(primary)
    if edit.constraint2 not in allowed:
        raise ValueError(
            f"{edit.constraint2} cannot sit beside "
            f"{CONSTRAINT_LABELS.get(primary, 'no primary constraint') if primary else 'no primary constraint'} "
            f"on {code}: a secondary constraint is the other limit of a window, so it "
            "needs a primary of on-or-after or on-or-before the other way"
        )


def _side(constraint: str) -> str:
    return "start" if constraint in _START_CONSTRAINTS else "finish"


def _snap(
    programme: Programme,
    calendars: dict[str, WorkCalendar],
    target: Activity,
    when: datetime,
    anchor: str,
    snap: bool,
) -> datetime:
    """A picked day as a working instant: see _constraint_date."""
    if not snap:
        return when
    calendar = calendars.get(target.clndr_id or programme.project.clndr_id)
    if calendar is None:
        return when
    if anchor == "start":
        return calendar.next_working_start(when)
    return calendar.previous_working_finish(when)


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
