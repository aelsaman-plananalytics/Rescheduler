"""Build a Programme from tokenized XER tables."""

from .dates import parse_p6_datetime as dt
from .fields import flag, hours, number, optional_text, text
from .model import (
    Activity,
    Calendar,
    P6Result,
    Programme,
    Project,
    Relationship,
    ScheduleOptions,
    WbsNode,
)
from .activity_codes import read_activity_codes
from .xer_tables import XerTable, parse_xer_tables


class XerParseError(ValueError):
    """The file is not a usable XER - a table the scheduler needs is missing."""


def parse_programme(content: bytes | str) -> Programme:
    """Parse an XER into the shape the scheduler consumes."""
    tables = parse_xer_tables(content)

    programme = Programme(
        project=_project(tables),
        schedule_options=_schedule_options(tables),
        calendars=_calendars(tables),
        wbs=_wbs(tables),
        activities=_activities(tables),
    )
    programme.relationships = _relationships(tables, set(programme.activities))
    codes, paths = read_activity_codes(tables)
    for task_id, activity in programme.activities.items():
        activity.codes = codes.get(task_id, {})
        activity.code_paths = paths.get(task_id, {})
    return programme


def _rows(tables: dict[str, XerTable], name: str) -> list[dict[str, str]]:
    table = tables.get(name)
    return table.rows if table else []


def _project(tables: dict[str, XerTable]) -> Project:
    rows = _rows(tables, "PROJECT")
    if not rows:
        raise XerParseError("XER has no PROJECT table")
    # Multi-project exports are out of scope: the first row wins and the
    # activities are taken as belonging to it. A genuine multi-project file
    # would need proj_id carried through every table, which nothing downstream
    # expects yet.
    row = rows[0]
    return Project(
        proj_id=text(row, "proj_id"),
        short_name=optional_text(row, "proj_short_name"),
        data_date=dt(row.get("last_recalc_date")),
        clndr_id=optional_text(row, "clndr_id"),
        scd_end_date=dt(row.get("scd_end_date")),
        plan_end_date=dt(row.get("plan_end_date")),
        critical_path_type=optional_text(row, "critical_path_type"),
        critical_drtn_hr_cnt=hours(row, "critical_drtn_hr_cnt"),
    )


def _schedule_options(tables: dict[str, XerTable]) -> ScheduleOptions:
    """SCHEDOPTIONS first, PROJECT second, documented defaults last.

    The order is not cosmetic. In the Programme A export the options live only in
    SCHEDOPTIONS and PROJECT carries no sched_* column at all, so a reader that
    starts from PROJECT finds nothing and the scheduler silently runs on
    defaults - progress override instead of retained logic, the wrong float
    type, the wrong lag calendar. Other exports do populate the PROJECT
    columns, which is why this is a fallback rather than a hard requirement.
    """
    row: dict[str, str] = {}
    project_rows = _rows(tables, "PROJECT")
    if project_rows:
        row.update(project_rows[0])

    schedoptions_rows = _rows(tables, "SCHEDOPTIONS")
    if schedoptions_rows:
        # SCHEDOPTIONS wins wherever it carries a non-blank value.
        row.update({k: v for k, v in schedoptions_rows[0].items() if v.strip()})

    defaults = ScheduleOptions()
    return ScheduleOptions(
        retained_logic=flag(row, "sched_retained_logic"),
        progress_override=flag(row, "sched_progress_override"),
        calendar_on_relationship_lag=(
            optional_text(row, "sched_calendar_on_relationship_lag")
            or defaults.calendar_on_relationship_lag
        ),
        float_type=optional_text(row, "sched_float_type") or defaults.float_type,
        use_expect_end=flag(row, "sched_use_expect_end_flag"),
        use_project_end_date_for_float=flag(
            row, "sched_use_project_end_date_for_float"
        ),
        open_critical=flag(row, "sched_open_critical_flag"),
        outer_depend_type=(
            optional_text(row, "sched_outer_depend_type") or defaults.outer_depend_type
        ),
        lag_early_start=flag(row, "sched_lag_early_start_flag"),
        enable_multiple_longest_path_calc=flag(
            row, "enable_multiple_longest_path_calc"
        ),
    )


def _calendars(tables: dict[str, XerTable]) -> dict[str, Calendar]:
    calendars: dict[str, Calendar] = {}
    for row in _rows(tables, "CALENDAR"):
        clndr_id = text(row, "clndr_id")
        if not clndr_id:
            continue
        calendars[clndr_id] = Calendar(
            clndr_id=clndr_id,
            clndr_name=text(row, "clndr_name"),
            clndr_type=optional_text(row, "clndr_type"),
            base_clndr_id=optional_text(row, "base_clndr_id"),
            proj_id=optional_text(row, "proj_id"),
            day_hr_cnt=hours(row, "day_hr_cnt"),
            week_hr_cnt=hours(row, "week_hr_cnt"),
            month_hr_cnt=hours(row, "month_hr_cnt"),
            year_hr_cnt=hours(row, "year_hr_cnt"),
            # Left raw and unstripped - Phase 2 tokenizes it on brackets.
            clndr_data=row.get("clndr_data", ""),
        )
    return calendars


def _wbs(tables: dict[str, XerTable]) -> dict[str, WbsNode]:
    nodes: dict[str, WbsNode] = {}
    for row in _rows(tables, "PROJWBS"):
        wbs_id = text(row, "wbs_id")
        if not wbs_id:
            continue
        nodes[wbs_id] = WbsNode(
            wbs_id=wbs_id,
            parent_wbs_id=optional_text(row, "parent_wbs_id"),
            wbs_short_name=text(row, "wbs_short_name"),
            wbs_name=text(row, "wbs_name"),
            proj_id=optional_text(row, "proj_id"),
        )
    return nodes


def _activities(tables: dict[str, XerTable]) -> dict[str, Activity]:
    activities: dict[str, Activity] = {}
    for row in _rows(tables, "TASK"):
        task_id = text(row, "task_id")
        if not task_id:
            continue
        activities[task_id] = Activity(
            task_id=task_id,
            task_code=text(row, "task_code"),
            task_name=text(row, "task_name"),
            wbs_id=optional_text(row, "wbs_id"),
            clndr_id=optional_text(row, "clndr_id"),
            task_type=text(row, "task_type"),
            status_code=text(row, "status_code"),
            duration_type=optional_text(row, "duration_type"),
            complete_pct_type=optional_text(row, "complete_pct_type"),
            phys_complete_pct=number(row, "phys_complete_pct"),
            target_drtn_hr_cnt=hours(row, "target_drtn_hr_cnt"),
            remain_drtn_hr_cnt=hours(row, "remain_drtn_hr_cnt"),
            act_start_date=dt(row.get("act_start_date")),
            act_end_date=dt(row.get("act_end_date")),
            target_start_date=dt(row.get("target_start_date")),
            target_end_date=dt(row.get("target_end_date")),
            cstr_type=optional_text(row, "cstr_type"),
            cstr_date=dt(row.get("cstr_date")),
            cstr_type2=optional_text(row, "cstr_type2"),
            cstr_date2=dt(row.get("cstr_date2")),
            expect_end_date=dt(row.get("expect_end_date")),
            suspend_date=dt(row.get("suspend_date")),
            resume_date=dt(row.get("resume_date")),
            external_early_start_date=dt(row.get("external_early_start_date")),
            external_late_end_date=dt(row.get("external_late_end_date")),
            p6=P6Result(
                early_start_date=dt(row.get("early_start_date")),
                early_end_date=dt(row.get("early_end_date")),
                late_start_date=dt(row.get("late_start_date")),
                late_end_date=dt(row.get("late_end_date")),
                rem_late_start_date=dt(row.get("rem_late_start_date")),
                rem_late_end_date=dt(row.get("rem_late_end_date")),
                restart_date=dt(row.get("restart_date")),
                reend_date=dt(row.get("reend_date")),
                total_float_hr_cnt=hours(row, "total_float_hr_cnt"),
                free_float_hr_cnt=hours(row, "free_float_hr_cnt"),
                driving_path_flag=flag(row, "driving_path_flag"),
                float_path=optional_text(row, "float_path"),
                float_path_order=optional_text(row, "float_path_order"),
            ),
        )
    return activities


def _relationships(
    tables: dict[str, XerTable], known_task_ids: set[str]
) -> list[Relationship]:
    """TASKPRED rows, keyed by P6's internal task_id.

    A row is kept only when its successor is in this file. An external
    predecessor - one in another project, absent from a single-project export -
    is kept deliberately: the link is a real constraint, and the successor's
    external_* dates stand in for the missing end per sched_outer_depend_type.
    Dropping those rows would silently loosen the schedule.
    """
    relationships: list[Relationship] = []
    for row in _rows(tables, "TASKPRED"):
        task_id = text(row, "task_id")
        pred_task_id = text(row, "pred_task_id")
        if not task_id or not pred_task_id:
            continue
        if task_id not in known_task_ids:
            continue
        relationships.append(
            Relationship(
                task_id=task_id,
                pred_task_id=pred_task_id,
                pred_type=text(row, "pred_type"),
                lag_hr_cnt=hours(row, "lag_hr_cnt") or 0.0,
                proj_id=optional_text(row, "proj_id"),
                pred_proj_id=optional_text(row, "pred_proj_id"),
            )
        )
    return relationships
