"""Comparing two runs of the pass: what the move actually did.

The point of the tool is this file. A planner does not want a second set of
dates, they want to know whether the end date moved, what moved with it, what
has stopped having slack, and what has gone negative.

Everything is measured in working hours on the project calendar, the same unit
P6 stores, and converted to days only for display.
"""

from dataclasses import dataclass
from datetime import datetime

from app.engine.calendars import build_work_calendars
from app.engine.scheduler import Schedule, ScheduledActivity
from app.parsing.model import Programme

__all__ = ["ActivityChange", "ScheduleDiff", "diff_schedules"]


@dataclass(frozen=True)
class ActivityChange:
    """One activity, before and after. Only built when something differs."""

    task_id: str
    task_code: str
    early_start_before: datetime | None
    early_start_after: datetime | None
    early_finish_before: datetime | None
    early_finish_after: datetime | None
    total_float_before: float | None
    total_float_after: float | None
    critical_before: bool
    critical_after: bool

    @property
    def moved(self) -> bool:
        return (
            self.early_start_before != self.early_start_after
            or self.early_finish_before != self.early_finish_after
        )

    @property
    def float_lost(self) -> float | None:
        """Positive means slack was eaten; negative means slack was handed back."""
        if self.total_float_before is None or self.total_float_after is None:
            return None
        return self.total_float_before - self.total_float_after

    @property
    def became_critical(self) -> bool:
        return self.critical_after and not self.critical_before

    @property
    def stopped_being_critical(self) -> bool:
        return self.critical_before and not self.critical_after

    @property
    def went_negative(self) -> bool:
        """Negative float is the thing a planner is looking for, so it is its own flag."""
        return (
            self.total_float_after is not None
            and self.total_float_after < 0
            and (self.total_float_before is None or self.total_float_before >= 0)
        )


@dataclass(frozen=True)
class ScheduleDiff:
    completion_before: datetime | None
    completion_after: datetime | None
    completion_slip_hours: float | None
    hours_per_day: float
    changes: tuple[ActivityChange, ...]
    unchanged: int

    @property
    def completion_slip_days(self) -> float | None:
        if self.completion_slip_hours is None or not self.hours_per_day:
            return None
        return self.completion_slip_hours / self.hours_per_day

    @property
    def completion_moved(self) -> bool:
        return bool(self.completion_slip_hours)

    @property
    def moved(self) -> tuple[ActivityChange, ...]:
        return tuple(c for c in self.changes if c.moved)

    @property
    def newly_critical(self) -> tuple[ActivityChange, ...]:
        return tuple(c for c in self.changes if c.became_critical)

    @property
    def no_longer_critical(self) -> tuple[ActivityChange, ...]:
        return tuple(c for c in self.changes if c.stopped_being_critical)

    @property
    def newly_negative(self) -> tuple[ActivityChange, ...]:
        return tuple(c for c in self.changes if c.went_negative)

    @property
    def float_eroded(self) -> tuple[ActivityChange, ...]:
        """Worst erosion first - where the programme got tighter."""
        eroded = [c for c in self.changes if (c.float_lost or 0) > 0]
        return tuple(sorted(eroded, key=lambda c: -(c.float_lost or 0)))


def diff_schedules(
    before: Schedule, after: Schedule, programme: Programme
) -> ScheduleDiff:
    """Compare two runs over the same activities."""
    changes: list[ActivityChange] = []
    unchanged = 0

    for task_id, was in before.activities.items():
        now = after.activities.get(task_id)
        if now is None:
            continue
        if _same(was, now):
            unchanged += 1
            continue
        changes.append(
            ActivityChange(
                task_id=task_id,
                task_code=was.task_code,
                early_start_before=was.early_start,
                early_start_after=now.early_start,
                early_finish_before=was.early_finish,
                early_finish_after=now.early_finish,
                total_float_before=was.total_float,
                total_float_after=now.total_float,
                critical_before=was.is_critical,
                critical_after=now.is_critical,
            )
        )

    return ScheduleDiff(
        completion_before=before.project_finish,
        completion_after=after.project_finish,
        completion_slip_hours=_slip(before, after, programme),
        hours_per_day=_hours_per_day(programme),
        changes=tuple(changes),
        unchanged=unchanged,
    )


def _same(was: ScheduledActivity, now: ScheduledActivity) -> bool:
    return (
        was.early_start == now.early_start
        and was.early_finish == now.early_finish
        and was.total_float == now.total_float
        and was.is_critical == now.is_critical
    )


def _slip(before: Schedule, after: Schedule, programme: Programme) -> float | None:
    """Working hours between the two completion dates, signed.

    Measured on the calendar rather than in elapsed time, so a slip over a
    Christmas shutdown reads as the working days it costs, not the calendar
    days it spans.
    """
    if before.project_finish is None or after.project_finish is None:
        return None
    calendar = build_work_calendars(programme.calendars).get(
        programme.project.clndr_id
    )
    if calendar is None:
        return None
    return calendar.work_hours_between(before.project_finish, after.project_finish)


def _hours_per_day(programme: Programme) -> float:
    record = programme.calendars.get(programme.project.clndr_id)
    return record.day_hr_cnt if record and record.day_hr_cnt else 8.0
