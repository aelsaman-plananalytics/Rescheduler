"""Critical force: which activities upstream of a milestone are holding it back.

Every activity on a driving path into the milestone - its drivers, their
drivers, and so on back to the data date - in turn has its remaining duration
set to zero, the whole programme is rescheduled, and the milestone's finish is
measured against where it was. Every test starts again from the programme as
imported, so one result never leans on another.

Only driving paths are tested. The milestone's date is set by its driving
chain; taking time out of an activity with float only adds to that float, so
the rest of the upstream network cannot bring the milestone in and is counted
rather than rescheduled once per activity. That was checked rather than
assumed - by testing every upstream activity on sixty random networks with all
four link types and lags, where every activity that brought the milestone in
was on a driving path.

The measure is how far the milestone comes in, in working hours on its own
calendar. A predecessor that brings it in by nothing is not necessarily
irrelevant: another predecessor may be driving it as well, or a constraint may
be holding it. So each test also records what is holding the milestone
afterwards, and that is what turns a zero into something a PM can act on.
"""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime

from app.engine.calendars import build_work_calendars
from app.engine.edits import Edit, apply_edit
from app.engine.scheduler import ForwardTrial, Schedule, schedule
from app.parsing.model import Programme

MILESTONES = ("TT_FinMile", "TT_Mile")
# Their duration is whatever they span, so there is no duration to take away.
SPANNING = ("TT_LOE", "TT_WBS")


@dataclass(frozen=True)
class Force:
    """One predecessor, and what zeroing it did to the milestone."""

    task_id: str
    task_code: str
    task_name: str
    remaining_hours: float | None
    critical: bool
    # Whether it was driving the milestone before the test.
    driving: bool
    # Working hours the milestone came in by. None when it was not tested.
    pull_hours: float | None
    finish_after: datetime | None
    # Activity IDs driving the milestone once this one is zeroed.
    held_by: list[str]
    held_by_constraint: bool
    # Why it was not tested, when it was not.
    skipped: str | None = None
    # For one that brought the milestone in by nothing: which special case it
    # is (see _why_nothing), and where its chain meets the one still holding
    # the milestone.
    case: str | None = None
    meets_at: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class CriticalForce:
    milestone_id: str
    milestone_code: str
    milestone_name: str
    finish: datetime | None
    held_by: list[str]
    held_by_constraint: bool
    forces: list[Force]
    # Unfinished activities upstream of the milestone but on no driving path
    # into it, so not tested.
    off_path: int = 0


class Cancelled(Exception):
    """The run was stopped before it finished."""


def check_milestone(programme: Programme, milestone_id: str) -> None:
    """Refuse anything critical force cannot be asked of, before any work starts."""
    milestone = programme.activities.get(milestone_id)
    if milestone is None:
        raise KeyError(f"no activity {milestone_id!r} in this programme")
    if milestone.task_type not in MILESTONES:
        raise ValueError(f"{milestone.task_code} is not a milestone - pick a finish milestone")
    if milestone.is_complete:
        raise ValueError(f"{milestone.task_code} is already complete, so nothing can bring it in")


def critical_force(
    programme: Programme,
    baseline: Schedule,
    milestone_id: str,
    progress: Callable[[int, int], None] | None = None,
    cancelled: Callable[[], bool] | None = None,
) -> CriticalForce:
    """Zero each activity on the driving paths into the milestone, in turn.

    `progress` is told (tested so far, to test) before the first test and
    after each one; `cancelled` is asked before each, and a True stops the
    run with Cancelled.
    """
    check_milestone(programme, milestone_id)
    milestone = programme.activities[milestone_id]

    calendars = build_work_calendars(programme.calendars)
    calendar = calendars.get(milestone.clndr_id or "") or calendars.get(
        programme.project.clndr_id or ""
    )
    before = baseline[milestone_id].early_finish
    drivers = baseline.driving.get(milestone_id, set())

    def codes(task_ids) -> list[str]:
        return sorted(programme.activities[t].task_code for t in task_ids if t in programme.activities)

    def constrained(driving: dict[str, set[str]]) -> bool:
        """Nothing upstream sets its date, and it has a constraint that could."""
        return not driving.get(milestone_id) and bool(milestone.cstr_type or milestone.cstr_type2)

    # Only the forward pass is rerun, and only where the change can reach,
    # unless something upstream needs the full pass (see ForwardTrial).
    trial = ForwardTrial(programme, baseline, milestone_id)

    def zeroed(pred_id: str) -> tuple[datetime | None, dict[str, set[str]]]:
        edited = apply_edit(programme, Edit(pred_id, duration_hours=0.0)).programme
        if trial.exact:
            return trial.run(edited.activities[pred_id])
        after = schedule(edited)
        return after[milestone_id].early_finish, after.driving

    on_path = _upstream(milestone_id, baseline.driving)
    predecessors: dict[str, set[str]] = {}
    for rel in programme.relationships:
        predecessors.setdefault(rel.task_id, set()).add(rel.pred_task_id)
    # Unfinished work only: finished work has nothing left to take out.
    off_path = sum(
        1
        for t in _upstream(milestone_id, predecessors) - on_path
        if t in programme.activities and not programme.activities[t].is_complete
    )

    ordered = sorted(
        (t for t in on_path if t in programme.activities),
        key=lambda t: programme.activities[t].task_code,
    )
    total = sum(1 for t in ordered if _skip_reason(programme.activities[t]) is None)
    done = 0
    if progress:
        progress(done, total)

    forces: list[Force] = []
    for pred_id in ordered:
        pred = programme.activities[pred_id]
        common = dict(
            task_id=pred_id,
            task_code=pred.task_code,
            task_name=pred.task_name,
            remaining_hours=pred.remain_drtn_hr_cnt,
            critical=baseline[pred_id].is_critical,
            # Drives the milestone directly, rather than further back.
            driving=pred_id in drivers,
        )

        skipped = _skip_reason(pred)
        if skipped:
            forces.append(
                Force(**common, pull_hours=None, finish_after=None, held_by=[],
                      held_by_constraint=False, skipped=skipped)
            )
            continue

        if cancelled and cancelled():
            raise Cancelled()
        finish_after, driving_after = zeroed(pred_id)
        pull = (
            round(calendar.work_hours_between(finish_after, before), 2)
            if calendar and before and finish_after
            else None
        )
        holding = _holding(milestone_id, pred_id, driving_after)
        case, meets_at = (
            _why_nothing(programme, baseline, pred_id, holding, constrained(driving_after))
            if pull is not None and pull <= 0
            else (None, [])
        )
        forces.append(
            Force(
                **common,
                pull_hours=pull,
                finish_after=finish_after,
                held_by=codes(holding),
                held_by_constraint=constrained(driving_after),
                case=case,
                meets_at=codes(meets_at),
            )
        )
        done += 1
        if progress:
            progress(done, total)

    # Most pull first, then by Activity ID; untested ones last.
    forces.sort(key=lambda f: (f.pull_hours is None, -(f.pull_hours or 0), f.task_code))
    return CriticalForce(
        milestone_id=milestone_id,
        milestone_code=milestone.task_code,
        milestone_name=milestone.task_name,
        finish=before,
        held_by=codes(drivers),
        held_by_constraint=constrained(baseline.driving),
        forces=forces,
        off_path=off_path,
    )


def _holding(milestone_id: str, zeroed_id: str, driving: dict[str, set[str]]) -> set[str]:
    """What drives the milestone once an activity is zeroed.

    The zeroed activity often still drives it - with no duration left it is
    just a moment on the path - so naming it says nothing. Look past it to
    whatever now sets its date.
    """
    drivers = set(driving.get(milestone_id, ()))
    if zeroed_id in drivers:
        drivers.discard(zeroed_id)
        drivers |= driving.get(zeroed_id, set())
    return drivers


def _why_nothing(
    programme: Programme,
    baseline: Schedule,
    zeroed_id: str,
    holding: set[str],
    held_by_constraint: bool,
) -> tuple[str, set[str]]:
    """Why cutting an activity on the driving path brought the milestone in by nothing.

    - "constraint": the milestone's own constraint holds it.
    - "shared_root": the chain still holding the milestone runs back to the
      same activity this one does, and that activity has work left in it -
      cutting it moves both chains at once.
    - "uncuttable_root": the chains do meet, but at something with no
      duration left - a milestone held by its own constraint, say - and
      nothing behind it drives it, so there is nothing there to cut. (Not
      finished work: that ends before the data date, so it drives nothing.)
    - "separate_chains": they never meet before the data date. Only cutting
      both brings the milestone in.
    - "data_date": nothing upstream is holding the milestone at all.

    Meeting points are found along driving links only, and only the nearest
    ones are named. A meeting point with nothing left to cut is looked past,
    to the nearest one further back that has.
    """
    if held_by_constraint:
        return "constraint", set()
    if not holding:
        return "data_date", set()

    common = _upstream(zeroed_id, baseline.driving)
    for other in holding:
        common &= _upstream(other, baseline.driving) | {other}
    if not common:
        return "separate_chains", set()

    def nearest(candidates: set[str]) -> set[str]:
        """Those with no other candidate downstream of them - one walk back
        from all of them at once, rather than one per pair."""
        behind: set[str] = set()
        stack = [p for c in candidates for p in baseline.driving.get(c, ())]
        while stack:
            task_id = stack.pop()
            if task_id not in behind:
                behind.add(task_id)
                stack.extend(baseline.driving.get(task_id, ()))
        return candidates - behind

    # Past a meeting point with nothing to cut, to the nearest one further
    # back that does have work left in it.
    cuttable = {
        c for c in common if c in programme.activities and _skip_reason(programme.activities[c]) is None
    }
    if cuttable:
        return "shared_root", nearest(cuttable)
    return "uncuttable_root", nearest(common)


def _upstream(task_id: str, edges: dict[str, set[str]]) -> set[str]:
    """Everything reachable backwards from an activity along the given edges."""
    found: set[str] = set()
    stack = [task_id]
    while stack:
        for pred_id in edges.get(stack.pop(), ()):
            if pred_id not in found and pred_id != task_id:
                found.add(pred_id)
                stack.append(pred_id)
    return found


def _skip_reason(pred) -> str | None:
    if pred.is_complete:
        return "the activity is complete"
    if pred.task_type in SPANNING:
        return "the activities that it spans set its duration"
    if not pred.remain_drtn_hr_cnt:
        return "the activity has no remaining duration"
    return None
