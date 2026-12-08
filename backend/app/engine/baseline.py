"""A P6 baseline: a second export of the same programme, to measure against.

Activities are matched by Activity ID (task_code), as P6 does when a baseline
is assigned - not by task_id, which is a database key and changes whenever the
project is copied or re-imported.

The baseline is not rescheduled. A baseline is a record of what was planned,
so its dates are the ones P6 stored in the file: the actual date where there
is one, otherwise the early date.

Variance follows P6: baseline minus current, in working hours on the
activity's own calendar. Negative is behind the baseline.
"""

from dataclasses import dataclass
from datetime import datetime

from app.engine.calendars import WorkCalendar, build_work_calendars
from app.engine.scheduler import Schedule
from app.parsing.model import Activity, Programme


@dataclass(frozen=True)
class BaselineDates:
    start: datetime | None
    finish: datetime | None


@dataclass(frozen=True)
class ProjectBaseline:
    """What was planned, keyed by Activity ID."""

    name: str
    data_date: datetime | None
    dates: dict[str, BaselineDates]


@dataclass(frozen=True)
class Variance:
    """One activity or WBS node measured against the baseline."""

    key: str
    bl_start: datetime | None
    bl_finish: datetime | None
    start_variance_hours: float | None
    finish_variance_hours: float | None


@dataclass(frozen=True)
class Comparison:
    baseline: ProjectBaseline
    activities: list[Variance]
    wbs: list[Variance]
    # In the current programme but not the baseline, and the other way round.
    added: list[str]
    deleted: list[str]
    bl_completion: datetime | None
    completion_variance_hours: float | None


def read_baseline(programme: Programme, name: str) -> ProjectBaseline:
    """The planned dates out of a parsed baseline export."""
    dates: dict[str, BaselineDates] = {}
    for a in programme.activities.values():
        dates[a.task_code] = BaselineDates(
            start=a.act_start_date or a.p6.early_start_date or a.p6.restart_date,
            finish=a.act_end_date or a.p6.early_end_date or a.p6.reend_date,
        )
    return ProjectBaseline(name=name, data_date=programme.data_date, dates=dates)


def compare(
    programme: Programme, schedule: Schedule, baseline: ProjectBaseline
) -> Comparison:
    """Measure the current schedule against the baseline."""
    calendars = build_work_calendars(programme.calendars)
    project_calendar = calendars.get(programme.project.clndr_id or "")

    def calendar_of(a: Activity) -> WorkCalendar | None:
        return calendars.get(a.clndr_id or "") or project_calendar

    activities: list[Variance] = []
    added: list[str] = []
    # Branch rollups: (current start, current finish, BL start, BL finish).
    rollup: dict[str, list[datetime | None]] = {}

    for a in programme.activities.values():
        start, finish = current_dates(a, schedule)
        planned = baseline.dates.get(a.task_code)
        if planned is None:
            added.append(a.task_code)
        else:
            activities.append(_measure(a.task_id, start, finish, planned, calendar_of(a)))
        for wbs_id in _branch(a.wbs_id, programme):
            dates = rollup.setdefault(wbs_id, [None, None, None, None])
            dates[0] = _earliest(dates[0], start)
            dates[1] = _latest(dates[1], finish)
            if planned is not None:
                dates[2] = _earliest(dates[2], planned.start)
                dates[3] = _latest(dates[3], planned.finish)

    wbs = [
        _measure(
            wbs_id,
            start,
            finish,
            BaselineDates(bl_start, bl_finish),
            project_calendar,
        )
        for wbs_id, (start, finish, bl_start, bl_finish) in rollup.items()
    ]

    current_codes = {a.task_code for a in programme.activities.values()}
    deleted = sorted(code for code in baseline.dates if code not in current_codes)

    bl_completion = None
    for planned in baseline.dates.values():
        bl_completion = _latest(bl_completion, planned.finish)

    return Comparison(
        baseline=baseline,
        activities=activities,
        wbs=wbs,
        added=sorted(added),
        deleted=deleted,
        bl_completion=bl_completion,
        completion_variance_hours=_hours(
            project_calendar, schedule.project_finish, bl_completion
        ),
    )


def current_dates(a: Activity, schedule: Schedule) -> tuple[datetime | None, datetime | None]:
    """P6's Start and Finish: actual where there is one, otherwise early.

    The schedule's early start for work in progress is where the remaining
    work picks up, not when the activity began, and P6 measures variance from
    when it began.
    """
    computed = schedule[a.task_id]
    return (
        a.act_start_date or computed.early_start,
        a.act_end_date or computed.early_finish,
    )


def _measure(
    key: str,
    start: datetime | None,
    finish: datetime | None,
    planned: BaselineDates,
    calendar: WorkCalendar | None,
) -> Variance:
    return Variance(
        key=key,
        bl_start=planned.start,
        bl_finish=planned.finish,
        start_variance_hours=_hours(calendar, start, planned.start),
        finish_variance_hours=_hours(calendar, finish, planned.finish),
    )


def _hours(
    calendar: WorkCalendar | None, current: datetime | None, planned: datetime | None
) -> float | None:
    """Baseline minus current, so a date later than planned is negative."""
    if calendar is None or current is None or planned is None:
        return None
    return round(calendar.work_hours_between(current, planned), 2)


def _branch(wbs_id: str | None, programme: Programme) -> list[str]:
    """The node an activity hangs from and every node above it."""
    chain: list[str] = []
    seen: set[str] = set()
    current = wbs_id
    while current and current in programme.wbs and current not in seen:
        seen.add(current)
        chain.append(current)
        current = programme.wbs[current].parent_wbs_id
    return chain


def _earliest(a: datetime | None, b: datetime | None) -> datetime | None:
    if a is None:
        return b
    if b is None:
        return a
    return min(a, b)


def _latest(a: datetime | None, b: datetime | None) -> datetime | None:
    if a is None:
        return b
    if b is None:
        return a
    return max(a, b)