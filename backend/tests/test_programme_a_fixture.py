"""The real programme, asserted against the profile in docs/fixture.md.

These are not parser unit tests - they are a guard on the document. Phase 4
validates the scheduler against this file's stored P6 results, so if the
profile drifts from the file the oracle is wrong and everything built on it is
measured against the wrong thing.

Skipped automatically when the private fixture is not present.
"""

from collections import Counter
from datetime import datetime

import pytest

from app.parsing import parse_programme
from app.parsing.xer_tables import parse_xer_tables


@pytest.fixture
def programme_a(programme_a_xer):
    return parse_programme(programme_a_xer)


def test_the_file_is_cp1252_not_utf8(programme_a_xer):
    """If this ever starts decoding as UTF-8 the fallback stops being exercised."""
    with pytest.raises(UnicodeDecodeError):
        programme_a_xer.decode("utf-8")


def test_table_counts(programme_a_xer):
    tables = parse_xer_tables(programme_a_xer)
    assert {name: len(table) for name, table in tables.items()} == {
        "CURRTYPE": 17,
        "FINTMPL": 1,
        "NONWORK": 7,
        "OBS": 1,
        "UDFTYPE": 4,
        "PROJECT": 1,
        "CALENDAR": 1,
        "SCHEDOPTIONS": 1,
        "PROJWBS": 73,
        "TASK": 432,
        "TASKPRED": 569,
        "UDFVALUE": 62,
    }


def test_dates(programme_a):
    assert programme_a.data_date == datetime(2026, 12, 1, 0, 0)
    assert programme_a.project.scd_end_date == datetime(2027, 11, 19, 16, 0)
    assert programme_a.project.must_finish_by is None


def test_activity_mix(programme_a):
    assert len(programme_a.activities) == 432
    assert Counter(a.task_type for a in programme_a.activities.values()) == {
        "TT_Task": 314,
        "TT_FinMile": 105,
        "TT_Mile": 13,
    }
    assert Counter(a.status_code for a in programme_a.activities.values()) == {
        "TK_Complete": 189,
        "TK_NotStart": 223,
        "TK_Active": 20,
    }


def test_logic_mix(programme_a):
    assert len(programme_a.relationships) == 569
    assert Counter(r.pred_type for r in programme_a.relationships) == {
        "PR_FS": 364,
        "PR_FF": 169,
        "PR_SS": 18,
        "PR_SF": 18,
    }


def test_lags_are_few_and_all_positive(programme_a):
    lags = [r.lag_hr_cnt for r in programme_a.relationships if r.lag_hr_cnt]
    assert len(lags) == 22
    assert min(lags) == 8.0
    assert max(lags) == 232.0
    assert all(lag > 0 for lag in lags)


def test_no_external_links(programme_a):
    assert not any(r.is_external for r in programme_a.relationships)


def test_constraints(programme_a):
    primary = Counter(a.cstr_type for a in programme_a.activities.values() if a.cstr_type)
    assert primary == {"CS_MSOA": 16, "CS_MEOA": 13}
    secondary = Counter(a.cstr_type2 for a in programme_a.activities.values() if a.cstr_type2)
    assert secondary == {"CS_MEOB": 1}
    assert not any(
        a.cstr_type in ("CS_MANDSTART", "CS_MANDFIN") for a in programme_a.activities.values()
    )


def test_single_calendar_is_the_project_default(programme_a):
    assert list(programme_a.calendars) == ["1184"]
    calendar = programme_a.calendars["1184"]
    # Not asserted by name: the calendar is named after a real organisation
    # and this repository is public. That it has one, and that the name
    # survives parsing, is the whole of what this line was checking.
    assert calendar.clndr_name
    assert calendar.clndr_type == "CA_Base"
    assert (calendar.day_hr_cnt, calendar.week_hr_cnt) == (8.0, 40.0)
    assert (calendar.month_hr_cnt, calendar.year_hr_cnt) == (172.0, 2000.0)
    assert programme_a.project.clndr_id == "1184"


def test_clndr_data_is_intact_and_single_line(programme_a):
    """This export writes it on one line, so it does not exercise the multi-line
    path - sample_minimal.xer does. Recorded here so the gap stays visible."""
    data = programme_a.calendars["1184"].clndr_data
    assert len(data) == 7837
    assert "\n" not in data
    assert data.count("(0||") > 300


def test_schedule_options(programme_a):
    options = programme_a.schedule_options
    assert options.retained_logic is True
    assert options.progress_override is False
    assert options.calendar_on_relationship_lag == "rcal_Predecessor"
    assert options.float_type == "FT_FF"
    assert options.use_expect_end is True
    assert options.use_project_end_date_for_float is True
    assert options.open_critical is False
    assert options.outer_depend_type == "SD_Both"
    assert options.lag_early_start is True
    assert options.enable_multiple_longest_path_calc is False


def test_project_carries_no_scheduling_options(programme_a_xer):
    """The reason SCHEDOPTIONS is read first: there is nothing in PROJECT.

    Not merely blank - the columns are absent from PROJECT's %F header, so a
    reader that starts there gets defaults and schedules the wrong programme.
    """
    project_fields = parse_xer_tables(programme_a_xer)["PROJECT"].fields
    sched_columns = [f for f in project_fields if f.startswith("sched_")]
    assert sched_columns == ["sched_wbs_heir_type"]


def test_critical_definition(programme_a):
    assert programme_a.project.critical_path_type == "CT_TotFloat"
    assert programme_a.project.critical_drtn_hr_cnt == 0.0


def test_open_ends(programme_a):
    """88 activities have no successor, not 6 - see docs/fixture.md."""
    has_successor = {r.pred_task_id for r in programme_a.relationships}
    no_successor = [a for a in programme_a.activities.values() if a.task_id not in has_successor]
    assert len(no_successor) == 88
    incomplete = [a for a in no_successor if not a.is_complete]
    assert len(incomplete) == 6
    # The six are not named here. They are real activity identifiers from a
    # client programme, and this repository is public; what the test is for is
    # the count and the fact that the rest of the open ends are finished work.
    assert all(a.task_id not in has_successor for a in incomplete)

    has_predecessor = {r.task_id for r in programme_a.relationships}
    no_predecessor = [
        a for a in programme_a.activities.values() if a.task_id not in has_predecessor
    ]
    assert len(no_predecessor) == 90
    assert all(a.is_complete for a in no_predecessor)


def test_out_of_sequence_links(programme_a):
    """Three FS links where the successor started before the predecessor finished.

    The whole of the retained-logic evidence in this fixture.
    """
    out_of_sequence = [
        (programme_a.activities[r.pred_task_id].task_code, programme_a.activities[r.task_id].task_code)
        for r in programme_a.relationships
        if r.pred_type == "PR_FS"
        and r.pred_task_id in programme_a.activities
        and programme_a.activities[r.task_id].is_started
        and not programme_a.activities[r.pred_task_id].is_complete
    ]
    assert len(out_of_sequence) == 3
    # Named by their shape rather than their codes: in each pair the successor
    # has started while the predecessor has not finished, which is the whole
    # of the retained-logic evidence this fixture carries.
    assert len({pair for pair in out_of_sequence}) == 3


def test_stored_float_is_the_oracle_for_243_activities(programme_a):
    """Complete activities carry no float, which bounds what Phase 4 can check."""
    with_float = [
        a for a in programme_a.activities.values() if a.p6.total_float_hr_cnt is not None
    ]
    assert len(with_float) == 243
    values = [a.p6.total_float_hr_cnt for a in with_float]
    assert min(values) == 0.0
    assert max(values) == 1912.0
    assert not any(v < 0 for v in values)
    assert sum(1 for v in values if v <= 0) == 2


def test_stored_early_dates_are_present_for_the_unfinished_work(programme_a):
    """Phase 4 needs these populated, with the time of day intact."""
    unfinished = [a for a in programme_a.activities.values() if not a.is_complete]
    assert all(a.p6.early_start_date is not None for a in unfinished)
    assert all(a.p6.early_end_date is not None for a in unfinished)
    assert {a.p6.early_start_date.hour for a in unfinished} != {0}
