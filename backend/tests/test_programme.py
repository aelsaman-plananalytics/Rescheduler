"""Building a Programme out of the tables, against the synthetic fixture."""

from datetime import datetime

import pytest

from app.parsing import XerParseError, parse_programme
from app.parsing.xer_tables import parse_xer_tables


@pytest.fixture
def programme(minimal_xer):
    return parse_programme(minimal_xer)


def test_project_and_data_date(programme):
    assert programme.project.proj_id == "100"
    assert programme.data_date == datetime(2027, 1, 4, 8, 0)
    assert programme.project.scd_end_date == datetime(2027, 2, 12, 16, 0)


def test_no_must_finish_by_when_plan_end_date_is_blank(programme):
    assert programme.project.must_finish_by is None


def test_a_file_without_a_project_table_is_rejected():
    with pytest.raises(XerParseError):
        parse_programme("%T\tTASK\n%F\ttask_id\n%R\t1\n%E\n")


def test_scrambled_column_order_is_read_correctly(programme):
    """TASK's columns in this fixture are in an order no real export uses."""
    activity = programme.activities["3"]
    assert activity.task_code == "SYN-120"
    assert activity.task_name == "Foundations"
    assert activity.task_type == "TT_Task"
    assert activity.status_code == "TK_NotStart"
    assert activity.target_drtn_hr_cnt == 160.0


def test_schedule_options_come_from_schedoptions(programme):
    options = programme.schedule_options
    assert options.retained_logic is True
    assert options.progress_override is False
    assert options.float_type == "FT_FF"
    assert options.calendar_on_relationship_lag == "rcal_Predecessor"
    assert options.use_project_end_date_for_float is True
    assert options.use_expect_end is True


def test_schedoptions_wins_over_project_when_both_carry_a_value():
    """Both tables can hold sched_*; SCHEDOPTIONS is authoritative."""
    text = (
        "%T\tPROJECT\n"
        "%F\tproj_id\tsched_retained_logic\tsched_float_type\n"
        "%R\t100\tN\tFT_SF\n"
        "%T\tSCHEDOPTIONS\n"
        "%F\tproj_id\tsched_retained_logic\tsched_float_type\n"
        "%R\t100\tY\tFT_FF\n"
        "%E\n"
    )
    options = parse_programme(text).schedule_options
    assert options.retained_logic is True
    assert options.float_type == "FT_FF"


def test_project_is_used_when_schedoptions_is_absent():
    """Some exports do populate PROJECT's sched_* columns."""
    text = (
        "%T\tPROJECT\n"
        "%F\tproj_id\tsched_retained_logic\tsched_float_type\n"
        "%R\t100\tY\tFT_SF\n"
        "%E\n"
    )
    options = parse_programme(text).schedule_options
    assert options.retained_logic is True
    assert options.float_type == "FT_SF"


def test_blank_schedoptions_cell_does_not_erase_the_project_value():
    text = (
        "%T\tPROJECT\n"
        "%F\tproj_id\tsched_float_type\n"
        "%R\t100\tFT_SF\n"
        "%T\tSCHEDOPTIONS\n"
        "%F\tproj_id\tsched_float_type\n"
        "%R\t100\t\n"
        "%E\n"
    )
    assert parse_programme(text).schedule_options.float_type == "FT_SF"


def test_calendars_keep_clndr_data_whole(programme):
    calendar = programme.calendars["900"]
    assert calendar.clndr_name == "Synthetic 5-day"
    assert calendar.day_hr_cnt == 8.0
    assert calendar.month_hr_cnt == 172.0
    assert "DaysOfWeek" in calendar.clndr_data
    assert "Exceptions" in calendar.clndr_data
    assert calendar.clndr_data.count("s|08:00|f|16:00") == 5


def test_activity_calendar_falls_back_to_the_project_default(programme):
    on_its_own_calendar = programme.activities["4"]
    assert programme.calendar_for(on_its_own_calendar).clndr_id == "901"

    no_calendar = programme.activities["1"]
    object.__setattr__(no_calendar, "clndr_id", None)
    assert programme.calendar_for(no_calendar).clndr_id == "900"


def test_p6_results_are_held_apart_from_inputs(programme):
    """The oracle lives on activity.p6 so the scheduler cannot read it by accident."""
    activity = programme.activities["2"]
    assert activity.p6.early_start_date == datetime(2027, 1, 4, 8, 0)
    assert activity.p6.late_end_date == datetime(2027, 1, 8, 16, 0)
    assert activity.p6.total_float_hr_cnt == 0.0
    assert not hasattr(activity, "early_start_date")


def test_complete_activity_carries_no_float(programme):
    assert programme.activities["1"].p6.total_float_hr_cnt is None


def test_status_helpers(programme):
    assert programme.activities["1"].is_complete
    assert programme.activities["2"].is_started
    assert not programme.activities["3"].is_started
    assert programme.activities["1"].is_milestone
    assert programme.activities["4"].is_milestone
    assert not programme.activities["3"].is_milestone


def test_relationships_keep_lags_in_hours(programme):
    by_pair = {(r.pred_task_id, r.task_id): r for r in programme.relationships}
    assert by_pair[("2", "3")].lag_hr_cnt == 8.0
    assert by_pair[("1", "2")].lag_hr_cnt == 0.0


def test_external_predecessors_are_kept_and_flagged(programme):
    external = [r for r in programme.relationships if r.is_external]
    assert len(external) == 1
    assert external[0].pred_task_id == "9001"
    assert external[0].task_id == "3"
    assert programme.activities["3"].external_early_start_date == datetime(2027, 1, 6, 8, 0)


def test_a_link_whose_successor_is_absent_is_dropped(programme):
    assert all(r.task_id in programme.activities for r in programme.relationships)
    assert not any(r.task_id == "9999" for r in programme.relationships)


def test_every_taskpred_row_is_accounted_for(minimal_xer, programme):
    """Four kept, one dropped - no row silently disappears for another reason."""
    raw = parse_xer_tables(minimal_xer)["TASKPRED"].rows
    assert len(raw) == 5
    assert len(programme.relationships) == 4


def test_wbs_parents(programme):
    assert programme.wbs["11"].parent_wbs_id == "10"
    assert programme.wbs["10"].parent_wbs_id is None
    assert programme.wbs["11"].wbs_name == "Enabling Works"


def test_constraints_are_parsed(programme):
    activity = programme.activities["3"]
    assert activity.cstr_type == "CS_MSOA"
    assert activity.cstr_date == datetime(2027, 1, 11, 8, 0)
    assert activity.cstr_type2 is None
