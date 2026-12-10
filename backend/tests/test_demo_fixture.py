"""The demo programme, asserted against its profile in docs/fixture.md.

A guard on the document and on the generator: if make_demo.py is changed or
re-run, these say what moved, and the profile has to be updated on purpose.
"""

from collections import Counter
from datetime import datetime

import pytest

from app.parsing import parse_programme
from app.parsing.xer_tables import parse_xer_tables


@pytest.fixture
def demo(demo_xer):
    return parse_programme(demo_xer)


def test_the_file_is_cp1252_not_utf8(demo_xer):
    """If this ever decodes as UTF-8 the fallback stops being exercised."""
    with pytest.raises(UnicodeDecodeError):
        demo_xer.decode("utf-8")


def test_table_counts(demo_xer):
    tables = parse_xer_tables(demo_xer)
    assert {name: len(table) for name, table in tables.items()} == {
        "CURRTYPE": 1,
        "PROJECT": 1,
        "SCHEDOPTIONS": 1,
        "CALENDAR": 2,
        "PROJWBS": 36,
        "TASK": 346,
        "TASKPRED": 518,
        "UDFTYPE": 1,
        "UDFVALUE": 40,
    }


def test_dates(demo):
    assert demo.data_date == datetime(2027, 3, 1, 0, 0)
    assert demo.project.scd_end_date == datetime(2029, 10, 23, 8, 0)
    assert demo.project.must_finish_by is None


def test_activity_mix(demo):
    assert len(demo.activities) == 346
    assert Counter(a.task_type for a in demo.activities.values()) == {
        "TT_Task": 309,
        "TT_FinMile": 36,
        "TT_Mile": 1,
    }
    assert Counter(a.status_code for a in demo.activities.values()) == {
        "TK_Complete": 92,
        "TK_NotStart": 235,
        "TK_Active": 19,
    }


def test_logic_mix(demo):
    assert len(demo.relationships) == 518
    assert Counter(r.pred_type for r in demo.relationships) == {
        "PR_FS": 375,
        "PR_FF": 76,
        "PR_SS": 50,
        "PR_SF": 17,
    }


def test_lags_are_few_and_all_positive(demo):
    lags = [r.lag_hr_cnt for r in demo.relationships if r.lag_hr_cnt]
    assert len(lags) == 25
    assert (min(lags), max(lags)) == (8.0, 120.0)


def test_no_external_links(demo):
    assert not any(r.is_external for r in demo.relationships)


def test_constraints(demo):
    primary = Counter(a.cstr_type for a in demo.activities.values() if a.cstr_type)
    assert primary == {"CS_MSOA": 16, "CS_MEOA": 11, "CS_ALAP": 2}
    secondary = Counter(a.cstr_type2 for a in demo.activities.values() if a.cstr_type2)
    assert secondary == {"CS_MEOB": 1}


def test_two_calendars_one_of_them_the_project_default(demo):
    assert sorted(demo.calendars) == ["5100", "5200"]
    assert demo.project.clndr_id == "5100"
    main, shifts = demo.calendars["5100"], demo.calendars["5200"]
    assert (main.day_hr_cnt, main.week_hr_cnt) == (8.0, 40.0)
    assert (shifts.day_hr_cnt, shifts.week_hr_cnt) == (9.0, 54.0)
    assert Counter(a.clndr_id for a in demo.activities.values()) == {"5100": 323, "5200": 23}


def test_clndr_data_is_intact_and_single_line(demo):
    """Written on one line, like most exports; sample_minimal.xer covers the
    multi-line case."""
    data = demo.calendars["5100"].clndr_data
    assert "\n" not in data
    assert data.count("(d|") == 272


def test_schedule_options(demo):
    options = demo.schedule_options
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


def test_project_carries_no_scheduling_options(demo_xer):
    """The reason SCHEDOPTIONS is read first, as in a real export: PROJECT
    has none of the columns."""
    project_fields = parse_xer_tables(demo_xer)["PROJECT"].fields
    assert [f for f in project_fields if f.startswith("sched_")] == ["sched_wbs_heir_type"]


def test_critical_definition(demo):
    assert demo.project.critical_path_type == "CT_TotFloat"
    assert demo.project.critical_drtn_hr_cnt == 0.0


def test_open_ends(demo):
    """One activity starts the programme and one finishes it; nothing else
    hangs loose."""
    has_successor = {r.pred_task_id for r in demo.relationships}
    has_predecessor = {r.task_id for r in demo.relationships}
    no_successor = [a for a in demo.activities.values() if a.task_id not in has_successor]
    no_predecessor = [a for a in demo.activities.values() if a.task_id not in has_predecessor]
    assert [a.task_name for a in no_successor] == ["Practical completion"]
    assert [a.task_name for a in no_predecessor] == ["Project start"]
    assert no_predecessor[0].is_complete


def test_out_of_sequence_links(demo):
    """FS links where the successor started before the predecessor finished:
    the retained-logic evidence."""
    out_of_sequence = [
        r
        for r in demo.relationships
        if r.pred_type == "PR_FS"
        and demo.activities[r.task_id].is_started
        and not demo.activities[r.pred_task_id].is_complete
    ]
    assert len(out_of_sequence) == 19


def test_stored_float_covers_the_unfinished_work(demo):
    """Complete activities carry no float, as in a real export."""
    with_float = [a for a in demo.activities.values() if a.p6.total_float_hr_cnt is not None]
    assert len(with_float) == 254
    assert all(not a.is_complete for a in with_float)
    values = [a.p6.total_float_hr_cnt for a in with_float]
    assert (min(values), max(values)) == (-144.0, 4904.0)
    assert sum(1 for v in values if v <= 0) == 68


def test_stored_early_dates_are_present_for_the_unfinished_work(demo):
    unfinished = [a for a in demo.activities.values() if not a.is_complete]
    assert all(a.p6.early_start_date is not None for a in unfinished)
    assert all(a.p6.early_end_date is not None for a in unfinished)
    assert {a.p6.early_start_date.hour for a in unfinished} != {0}


def test_the_generator_reproduces_the_file(demo_xer, tmp_path, monkeypatch):
    """The committed file is exactly what make_demo.py builds - so it can be
    rebuilt, and nobody has hand-edited it."""
    import importlib.util
    from pathlib import Path

    path = Path(__file__).parent / "fixtures" / "make_demo.py"
    spec = importlib.util.spec_from_file_location("make_demo", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "OUT", tmp_path / "demo.xer")
    module.main()
    assert (tmp_path / "demo.xer").read_bytes() == demo_xer
