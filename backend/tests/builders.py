"""Small synthetic programmes, built in Python rather than parsed from an XER.

A unit test for one relationship type wants a two-activity network and nothing
else. Writing that as an XER and parsing it back would test the parser again
and bury the thing under examination; building the model directly keeps each
test about the scheduler.

The calendar here is deliberately the shape of the real one - Monday to Friday,
08:00 to 16:00 - so the boundary conventions these tests pin down are the same
conventions the Programme A comparison exercises.
"""

from datetime import datetime

from app.parsing.model import (
    Activity,
    Calendar,
    Programme,
    Project,
    Relationship,
    ScheduleOptions,
    WbsNode,
)

# P6 numbers days 1-7 as Sunday-Saturday, so 2-6 is Monday to Friday.
FIVE_DAY = (
    "(0||CalendarData()("
    "(0||DaysOfWeek()("
    "(0||1()())"
    "(0||2()((0||0(s|08:00|f|16:00)())))"
    "(0||3()((0||0(s|08:00|f|16:00)())))"
    "(0||4()((0||0(s|08:00|f|16:00)())))"
    "(0||5()((0||0(s|08:00|f|16:00)())))"
    "(0||6()((0||0(s|08:00|f|16:00)())))"
    "(0||7()())"
    "))))"
)

# A calendar that states no working time of its own - the shape P6 writes for
# one that exists only to add exceptions on top of its parent.
NO_WEEK_OF_ITS_OWN = "(0||CalendarData()((0||DaysOfWeek()())))"

MONDAY = datetime(2027, 1, 4, 8, 0)
DATA_DATE = datetime(2027, 1, 4, 0, 0)


def calendar(
    clndr_id: str = "1",
    base_clndr_id: str | None = None,
    clndr_data: str = FIVE_DAY,
) -> Calendar:
    return Calendar(
        clndr_id=clndr_id,
        clndr_name="5 day 8 hour",
        clndr_type="CA_Base",
        base_clndr_id=base_clndr_id,
        proj_id="P",
        day_hr_cnt=8.0,
        week_hr_cnt=40.0,
        month_hr_cnt=None,
        year_hr_cnt=None,
        clndr_data=clndr_data,
    )


def activity(
    task_code: str,
    duration: float = 8.0,
    task_type: str = "TT_Task",
    status: str = "TK_NotStart",
    act_start: datetime | None = None,
    act_end: datetime | None = None,
    cstr_type: str | None = None,
    cstr_date: datetime | None = None,
    cstr_type2: str | None = None,
    cstr_date2: datetime | None = None,
    clndr_id: str = "1",
    expect_end: datetime | None = None,
    suspend: datetime | None = None,
    resume: datetime | None = None,
    wbs_id: str | None = None,
) -> Activity:
    return Activity(
        task_id=task_code,
        task_code=task_code,
        task_name=task_code,
        wbs_id=wbs_id,
        clndr_id=clndr_id,
        task_type=task_type,
        status_code=status,
        duration_type="DT_FixedDrtn",
        complete_pct_type=None,
        phys_complete_pct=None,
        target_drtn_hr_cnt=duration,
        remain_drtn_hr_cnt=duration,
        act_start_date=act_start,
        act_end_date=act_end,
        target_start_date=None,
        target_end_date=None,
        cstr_type=cstr_type,
        cstr_date=cstr_date,
        cstr_type2=cstr_type2,
        cstr_date2=cstr_date2,
        expect_end_date=expect_end,
        suspend_date=suspend,
        resume_date=resume,
        external_early_start_date=None,
        external_late_end_date=None,
    )


def link(pred: str, succ: str, pred_type: str = "PR_FS", lag: float = 0.0) -> Relationship:
    return Relationship(
        task_id=succ,
        pred_task_id=pred,
        pred_type=pred_type,
        lag_hr_cnt=lag,
        proj_id="P",
        pred_proj_id="P",
    )


def wbs_node(wbs_id: str, parent_wbs_id: str | None = None) -> WbsNode:
    return WbsNode(
        wbs_id=wbs_id,
        parent_wbs_id=parent_wbs_id,
        wbs_short_name=wbs_id,
        wbs_name=f"node {wbs_id}",
        proj_id="P",
    )


def programme(
    activities,
    relationships=(),
    wbs=(),
    data_date: datetime = DATA_DATE,
    must_finish_by: datetime | None = None,
    critical_path_type: str = "CT_TotFloat",
    critical_hours: float = 0.0,
    calendars: dict | None = None,
    **options,
) -> Programme:
    return Programme(
        project=Project(
            proj_id="P",
            data_date=data_date,
            clndr_id="1",
            scd_end_date=None,
            plan_end_date=must_finish_by,
            critical_path_type=critical_path_type,
            critical_drtn_hr_cnt=critical_hours,
        ),
        schedule_options=ScheduleOptions(**options),
        calendars=calendars or {"1": calendar()},
        wbs={node.wbs_id: node for node in wbs},
        activities={a.task_id: a for a in activities},
        relationships=list(relationships),
    )
