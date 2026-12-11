"""Typed view of the tables the scheduler needs.

P6's own stored results are deliberately held apart from the activity's inputs,
in P6Result. They are the test oracle (decisions.md #2), so the scheduler must
never read them - keeping them on a separate object makes that a visible
mistake rather than an easy one. Phase 4 compares its own output against these
values; nothing else should touch them.

Durations, lags and float stay in hours throughout, exactly as P6 stores them.
"""

from dataclasses import dataclass, field
from datetime import datetime


@dataclass(frozen=True)
class P6Result:
    """What P6 calculated for an activity. The oracle, never an input."""

    early_start_date: datetime | None = None
    early_end_date: datetime | None = None
    late_start_date: datetime | None = None
    late_end_date: datetime | None = None
    rem_late_start_date: datetime | None = None
    rem_late_end_date: datetime | None = None
    restart_date: datetime | None = None
    reend_date: datetime | None = None
    total_float_hr_cnt: float | None = None
    free_float_hr_cnt: float | None = None
    driving_path_flag: bool = False
    float_path: str | None = None
    float_path_order: str | None = None


@dataclass
class Activity:
    """One TASK row: everything the scheduler is allowed to read."""

    task_id: str
    task_code: str
    task_name: str
    wbs_id: str | None
    clndr_id: str | None
    task_type: str
    status_code: str
    duration_type: str | None
    complete_pct_type: str | None
    phys_complete_pct: float | None

    target_drtn_hr_cnt: float | None
    remain_drtn_hr_cnt: float | None

    act_start_date: datetime | None
    act_end_date: datetime | None
    target_start_date: datetime | None
    target_end_date: datetime | None

    cstr_type: str | None
    cstr_date: datetime | None
    cstr_type2: str | None
    cstr_date2: datetime | None
    expect_end_date: datetime | None

    suspend_date: datetime | None
    resume_date: datetime | None

    external_early_start_date: datetime | None
    external_late_end_date: datetime | None

    p6: P6Result = field(default_factory=P6Result)

    # Activity codes, for grouping and filtering only - the scheduler never
    # reads them (activity_codes.py).
    codes: dict[str, str] = field(default_factory=dict)
    code_paths: dict[str, list[str]] = field(default_factory=dict)

    @property
    def is_complete(self) -> bool:
        return self.status_code == "TK_Complete"

    @property
    def is_started(self) -> bool:
        return self.status_code in ("TK_Active", "TK_Complete")

    @property
    def is_milestone(self) -> bool:
        return self.task_type in ("TT_Mile", "TT_FinMile")


@dataclass(frozen=True)
class Relationship:
    """One TASKPRED row. pred_task_id drives task_id."""

    task_id: str
    pred_task_id: str
    pred_type: str
    lag_hr_cnt: float
    proj_id: str | None = None
    pred_proj_id: str | None = None

    @property
    def is_external(self) -> bool:
        """True when the predecessor lives in another project.

        Such a predecessor is not in a single-project export at all; the
        successor's external_early_start_date / external_late_end_date stand in
        for it, per sched_outer_depend_type. These rows are kept rather than
        dropped - a CPM pass that discards them loses real constraints.
        """
        return bool(
            self.proj_id and self.pred_proj_id and self.proj_id != self.pred_proj_id
        )


@dataclass(frozen=True)
class Calendar:
    """One CALENDAR row. clndr_data is left raw - Phase 2 parses it."""

    clndr_id: str
    clndr_name: str
    clndr_type: str | None
    base_clndr_id: str | None
    proj_id: str | None
    day_hr_cnt: float | None
    week_hr_cnt: float | None
    month_hr_cnt: float | None
    year_hr_cnt: float | None
    clndr_data: str


@dataclass(frozen=True)
class WbsNode:
    wbs_id: str
    parent_wbs_id: str | None
    wbs_short_name: str
    wbs_name: str
    proj_id: str | None


@dataclass(frozen=True)
class Project:
    proj_id: str
    data_date: datetime | None
    clndr_id: str | None
    scd_end_date: datetime | None
    plan_end_date: datetime | None
    critical_path_type: str | None
    critical_drtn_hr_cnt: float | None
    # P6's Project ID ("EGL3-4"). The same in every update of one project,
    # so it is what saved views are kept against.
    short_name: str | None = None

    @property
    def must_finish_by(self) -> datetime | None:
        """plan_end_date is P6's must-finish-by. Usually absent."""
        return self.plan_end_date


@dataclass(frozen=True)
class ScheduleOptions:
    """The settings that change what F9 produces.

    Read from SCHEDOPTIONS first. In the Programme A export PROJECT carries no sched_*
    column at all, so a reader that starts from PROJECT gets nothing and falls
    back to defaults that do not match the programme. See fixture.md.
    """

    retained_logic: bool = True
    progress_override: bool = False
    calendar_on_relationship_lag: str = "rcal_Predecessor"
    float_type: str = "FT_FF"
    use_expect_end: bool = False
    use_project_end_date_for_float: bool = True
    open_critical: bool = False
    outer_depend_type: str = "SD_Both"
    lag_early_start: bool = False
    enable_multiple_longest_path_calc: bool = False


@dataclass
class Programme:
    """Everything parsed out of one XER, keyed the way the scheduler needs it."""

    project: Project
    schedule_options: ScheduleOptions
    calendars: dict[str, Calendar] = field(default_factory=dict)
    wbs: dict[str, WbsNode] = field(default_factory=dict)
    activities: dict[str, Activity] = field(default_factory=dict)
    relationships: list[Relationship] = field(default_factory=list)

    @property
    def data_date(self) -> datetime | None:
        return self.project.data_date

    def calendar_for(self, activity: Activity) -> Calendar | None:
        """The activity's own calendar, falling back to the project default."""
        clndr_id = activity.clndr_id or self.project.clndr_id
        return self.calendars.get(clndr_id) if clndr_id else None
