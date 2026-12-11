"""What the API sends over the wire.

These are a view of the engine's own objects, not a second model of the
programme. Nothing here calculates anything: a field that holds a date holds a
date the scheduler produced.
"""

from datetime import datetime

from pydantic import BaseModel

from app.engine.baseline import Comparison, Variance
from app.api.jobs import Job
from app.engine.critical_force import CriticalForce, Force
from app.engine.diff import ActivityChange, ScheduleDiff
from app.engine.edits import CONSTRAINT_LABELS, PulledBack
from app.engine.limitations import Limitation, check_support
from app.engine.scheduler import Schedule
from app.parsing.model import Activity, Programme


class ActivityOut(BaseModel):
    """One row in the activity table."""

    task_id: str
    task_code: str
    task_name: str
    task_type: str
    status: str
    wbs_id: str | None
    remaining_hours: float | None
    original_hours: float | None
    percent_complete: float | None
    # The activity's own calendar, not the project's: a duration typed in days
    # means different hours on a 8-hour calendar than on a 12-hour one.
    hours_per_day: float
    early_start: datetime | None
    early_finish: datetime | None
    total_float: float | None
    is_critical: bool
    constraint: str | None
    constraint_date: datetime | None
    constraint2: str | None = None
    constraint_date2: datetime | None = None
    # Activity codes: type name to the assigned value, and - only where the
    # values nest - the root-to-leaf chain (parsing/activity_codes.py).
    codes: dict[str, str] = {}
    code_paths: dict[str, list[str]] = {}

    @classmethod
    def build(
        cls, activity: Activity, schedule: Schedule, programme: Programme
    ) -> "ActivityOut":
        computed = schedule[activity.task_id]
        calendar = programme.calendars.get(
            activity.clndr_id or programme.project.clndr_id
        )
        return cls(
            task_id=activity.task_id,
            task_code=activity.task_code,
            task_name=activity.task_name,
            task_type=activity.task_type,
            status=activity.status_code,
            wbs_id=activity.wbs_id,
            remaining_hours=activity.remain_drtn_hr_cnt,
            original_hours=activity.target_drtn_hr_cnt,
            percent_complete=_percent_complete(activity),
            hours_per_day=(
                calendar.day_hr_cnt if calendar and calendar.day_hr_cnt else 8.0
            ),
            early_start=computed.early_start,
            early_finish=computed.early_finish,
            total_float=computed.total_float,
            is_critical=computed.is_critical,
            constraint=activity.cstr_type,
            constraint_date=activity.cstr_date,
            constraint2=activity.cstr_type2,
            constraint_date2=activity.cstr_date2,
            codes=activity.codes,
            code_paths=activity.code_paths,
        )

def _percent_complete(activity: Activity) -> float | None:
    """P6's activity % complete, read the way the activity's percent complete
    type says to read it.

    Physical is whatever was entered. Duration is how much of the original
    duration is used up. Units needs the resource assignments, which this tool
    does not read, so it is left blank rather than guessed - except at the two
    ends, where the status alone settles it.
    """
    if activity.status_code == "TK_Complete":
        return 100.0
    kind = activity.complete_pct_type or "CP_Drtn"
    if kind == "CP_Phys":
        return activity.phys_complete_pct
    if activity.status_code == "TK_NotStart":
        return 0.0
    if kind != "CP_Drtn":
        return None
    original = activity.target_drtn_hr_cnt
    remaining = activity.remain_drtn_hr_cnt
    if original is None or remaining is None or original <= 0:
        return None
    used = (original - remaining) / original * 100
    return round(min(100.0, max(0.0, used)), 1)

class LimitationOut(BaseModel):
    """Something this tool cannot tell the user about this programme."""

    code: str
    severity: str
    message: str
    count: int

    @classmethod
    def build(cls, limitation: Limitation) -> "LimitationOut":
        return cls(
            code=limitation.code,
            severity=limitation.severity,
            message=limitation.message,
            count=limitation.count,
        )


class WbsOut(BaseModel):
    """One node of the work breakdown structure.

    The whole tree is sent, intermediate nodes included: grouping the grid by
    WBS needs the branches an activity hangs beneath, not only the one it
    hangs from. `activity_count` is how many hang directly here, so a filter
    can still offer only the branches that can select something.
    """

    wbs_id: str
    parent_wbs_id: str | None
    name: str
    short_name: str
    path: str
    activity_count: int


class LinkOut(BaseModel):
    """One relationship, as the UI needs to show and cut it."""

    pred_task_id: str
    task_id: str
    pred_type: str
    lag_hr_cnt: float


class ProgrammeOut(BaseModel):
    """What the user gets back after importing a file."""

    id: str
    name: str
    # P6's Project ID, the same in every update of one project. Saved views
    # are kept against it, so they carry over to the next update.
    project_code: str | None = None
    data_date: datetime | None
    completion: datetime | None
    hours_per_day: float
    activity_count: int
    relationship_count: int
    critical_count: int
    critical_by: str
    limitations: list[LimitationOut]
    activities: list[ActivityOut]
    wbs: list[WbsOut]
    # The logic, so the browser can show an activity's links and cut them.
    links: list[LinkOut]

    @classmethod
    def build(cls, programme_id: str, programme: Programme, schedule: Schedule, name: str):
        rows = [
            ActivityOut.build(a, schedule, programme)
            for a in sorted(programme.activities.values(), key=lambda a: a.task_code)
        ]
        calendar = programme.calendars.get(programme.project.clndr_id)
        return cls(
            id=programme_id,
            name=name,
            project_code=programme.project.short_name,
            data_date=programme.data_date,
            completion=schedule.project_finish,
            hours_per_day=(calendar.day_hr_cnt if calendar and calendar.day_hr_cnt else 8.0),
            activity_count=len(programme.activities),
            relationship_count=len(programme.relationships),
            critical_count=sum(1 for r in rows if r.is_critical),
            critical_by=(
                "longest path"
                if programme.project.critical_path_type == "CT_LongestPath"
                else "total float"
            ),
            limitations=[
                LimitationOut.build(limit) for limit in check_support(programme)
            ],
            activities=rows,
            wbs=_wbs_with_activities(programme),
            links=[
                LinkOut(
                    pred_task_id=r.pred_task_id,
                    task_id=r.task_id,
                    pred_type=r.pred_type,
                    lag_hr_cnt=r.lag_hr_cnt,
                )
                for r in programme.relationships
            ],
        )


class EditIn(BaseModel):
    """One proposed change, as the UI reports it.

    `to` is the date asked for and `constraint` the P6 constraint that holds
    it there - with no constraint the date is pulled back, as P6 would.
    `duration_hours` changes how much work is left. Any of them may stand
    alone, and together they are one change, not several.
    """

    task_id: str
    to: datetime | None = None
    anchor: str = "start"
    constraint: str | None = None
    duration_hours: float | None = None
    # The secondary constraint, and the date it holds.
    constraint2: str | None = None
    to2: datetime | None = None


class LinkIn(BaseModel):
    """Adding or cutting one relationship."""

    pred_task_id: str
    task_id: str
    action: str = "add"
    pred_type: str = "PR_FS"
    lag_hr_cnt: float = 0.0


class ChangesIn(BaseModel):
    """Everything being proposed, applied together in one reschedule."""

    edits: list[EditIn] = []
    links: list[LinkIn] = []

class VarianceOut(BaseModel):
    """One activity (keyed by task_id) or WBS node (by wbs_id) against the baseline.

    Variance is P6's: baseline minus current, in working hours, so negative is
    behind. Activities are measured on their own calendar, WBS nodes on the
    project calendar.
    """

    key: str
    bl_start: datetime | None
    bl_finish: datetime | None
    start_variance_hours: float | None
    finish_variance_hours: float | None

    @classmethod
    def build(cls, v: Variance) -> "VarianceOut":
        return cls(
            key=v.key,
            bl_start=v.bl_start,
            bl_finish=v.bl_finish,
            start_variance_hours=v.start_variance_hours,
            finish_variance_hours=v.finish_variance_hours,
        )

class BaselineOut(BaseModel):
    """The programme measured against an imported P6 baseline."""

    name: str
    data_date: datetime | None
    matched_count: int
    added: list[str]
    deleted: list[str]
    bl_completion: datetime | None
    completion_variance_hours: float | None
    activities: list[VarianceOut]
    wbs: list[VarianceOut]

    @classmethod
    def build(cls, comparison: Comparison) -> "BaselineOut":
        return cls(
            name=comparison.baseline.name,
            data_date=comparison.baseline.data_date,
            matched_count=len(comparison.activities),
            added=comparison.added,
            deleted=comparison.deleted,
            bl_completion=comparison.bl_completion,
            completion_variance_hours=comparison.completion_variance_hours,
            activities=[VarianceOut.build(v) for v in comparison.activities],
            wbs=[VarianceOut.build(v) for v in comparison.wbs],
        )

class ForceOut(BaseModel):
    """One predecessor of the milestone, and what zeroing it did."""

    task_id: str
    task_code: str
    task_name: str
    remaining_hours: float | None
    critical: bool
    driving: bool
    pull_hours: float | None
    finish_after: datetime | None
    held_by: list[str]
    held_by_constraint: bool
    skipped: str | None
    # Why one that brought the milestone in by nothing did not: constraint,
    # shared_root, uncuttable_root, separate_chains or data_date.
    case: str | None
    meets_at: list[str]

    @classmethod
    def build(cls, f: Force) -> "ForceOut":
        return cls(**f.__dict__)


class CriticalForceOut(BaseModel):
    """Which of a milestone's predecessors can bring it in, and by how much."""

    milestone_id: str
    milestone_code: str
    milestone_name: str
    finish: datetime | None
    held_by: list[str]
    held_by_constraint: bool
    forces: list[ForceOut]
    # Upstream of the milestone but on no driving path, so not tested.
    off_path: int

    @classmethod
    def build(cls, result: CriticalForce) -> "CriticalForceOut":
        return cls(
            milestone_id=result.milestone_id,
            milestone_code=result.milestone_code,
            milestone_name=result.milestone_name,
            finish=result.finish,
            held_by=result.held_by,
            held_by_constraint=result.held_by_constraint,
            forces=[ForceOut.build(f) for f in result.forces],
            off_path=result.off_path,
        )


class CriticalForceJobOut(BaseModel):
    """A critical force run in the background, and how far it has got."""

    id: str
    milestone_id: str
    # running, done, failed or cancelled.
    status: str
    done: int
    total: int
    result: CriticalForceOut | None
    error: str | None

    @classmethod
    def build(cls, job: Job) -> "CriticalForceJobOut":
        return cls(
            id=job.id,
            milestone_id=job.milestone_id,
            status=job.status,
            done=job.done,
            total=job.total,
            result=CriticalForceOut.build(job.result) if job.result else None,
            error=job.error,
        )


class ChangeOut(BaseModel):
    task_id: str
    task_code: str
    task_name: str
    early_start_before: datetime | None
    early_start_after: datetime | None
    early_finish_before: datetime | None
    early_finish_after: datetime | None
    total_float_before: float | None
    total_float_after: float | None
    float_lost: float | None
    critical_before: bool
    critical_after: bool
    moved: bool
    became_critical: bool
    went_negative: bool

    @classmethod
    def build(cls, change: ActivityChange, name: str) -> "ChangeOut":
        return cls(
            task_id=change.task_id,
            task_code=change.task_code,
            task_name=name,
            early_start_before=change.early_start_before,
            early_start_after=change.early_start_after,
            early_finish_before=change.early_finish_before,
            early_finish_after=change.early_finish_after,
            total_float_before=change.total_float_before,
            total_float_after=change.total_float_after,
            float_lost=change.float_lost,
            critical_before=change.critical_before,
            critical_after=change.critical_after,
            moved=change.moved,
            became_critical=change.became_critical,
            went_negative=change.went_negative,
        )


class PulledBackOut(BaseModel):
    """A date asked for with no constraint, and where P6 puts the activity instead."""

    task_id: str
    task_code: str
    anchor: str
    asked: datetime
    # Where the reschedule put that end of the activity.
    scheduled: datetime | None
    # What sets the date it went to: Activity IDs, or empty for the data date.
    held_by: list[str]

    @classmethod
    def build(cls, p: PulledBack, programme: Programme, after: Schedule) -> "PulledBackOut":
        out = after[p.task_id]
        return cls(
            task_id=p.task_id,
            task_code=p.task_code,
            anchor=p.anchor,
            asked=p.asked,
            scheduled=out.early_start if p.anchor == "start" else out.early_finish,
            held_by=sorted(
                programme.activities[t].task_code
                for t in after.driving.get(p.task_id, ())
                if t in programme.activities
            ),
        )


class DiffOut(BaseModel):
    """The answer to "what did that do?"."""

    completion_before: datetime | None
    completion_after: datetime | None
    slip_hours: float | None
    slip_days: float | None
    replaced_constraints: list[str]
    moved_count: int
    unchanged_count: int
    changes: list[ChangeOut]
    newly_critical: list[str]
    newly_negative: list[str]
    # Dates asked for with nothing to hold them, so P6 put them back.
    pulled_back: list[PulledBackOut] = []
    # The rescheduled programme against the P6 baseline, when one is loaded.
    baseline: BaselineOut | None = None    

    @classmethod
    def build(
        cls,
        diff: ScheduleDiff,
        programme: Programme,
        replaced,
        baseline: Comparison | None = None,
        pulled_back: list[PulledBackOut] | None = None,    
    ) -> "DiffOut":
        def name(task_id: str) -> str:
            activity = programme.activities.get(task_id)
            return activity.task_name if activity else ""

        return cls(
            completion_before=diff.completion_before,
            completion_after=diff.completion_after,
            slip_hours=diff.completion_slip_hours,
            slip_days=diff.completion_slip_days,
            replaced_constraints=[
                f"{r.task_code}: {'secondary ' if r.secondary else ''}"
                f"{CONSTRAINT_LABELS.get(r.constraint, r.constraint)}"
                + (f" {r.date:%Y-%m-%d %H:%M}" if r.date else "")
                for r in replaced
            ],
            moved_count=len(diff.moved),
            unchanged_count=diff.unchanged,
            changes=[ChangeOut.build(c, name(c.task_id)) for c in diff.changes],
            newly_critical=[c.task_code for c in diff.newly_critical],
            newly_negative=[c.task_code for c in diff.newly_negative],
            pulled_back=pulled_back or [],
            baseline=BaselineOut.build(baseline) if baseline else None,            
        )


def _wbs_with_activities(programme: Programme) -> list[WbsOut]:
    """The whole WBS tree, each node with its full path and its own count.

    The path is built by walking parents, with a guard on the walk: a parent
    chain that loops would otherwise hang the import, and nothing in an XER
    guarantees it does not.
    """
    counts: dict[str, int] = {}
    for a in programme.activities.values():
        if a.wbs_id:
            counts[a.wbs_id] = counts.get(a.wbs_id, 0) + 1

    def label(node) -> str:
        return node.wbs_name or node.wbs_short_name

    def path_of(wbs_id: str) -> str:
        parts: list[str] = []
        seen: set[str] = set()
        current: str | None = wbs_id
        while current and current not in seen and current in programme.wbs:
            seen.add(current)
            node = programme.wbs[current]
            parts.append(label(node))
            current = node.parent_wbs_id
        return " / ".join(reversed(parts))

    rows = [
        WbsOut(
            wbs_id=node.wbs_id,
            parent_wbs_id=(
                node.parent_wbs_id if node.parent_wbs_id in programme.wbs else None
            ),
            name=label(node),
            short_name=node.wbs_short_name,
            path=path_of(node.wbs_id),
            activity_count=counts.get(node.wbs_id, 0),
        )
        for node in programme.wbs.values()
    ]
    return sorted(rows, key=lambda r: r.path)
