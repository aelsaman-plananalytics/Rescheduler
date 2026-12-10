"""The whole pass against the dates stored in a programme file.

Run twice over:

- **demo**: the invented programme in the repository. Its stored dates are
  this tool's own answers from when it was built (see make_demo.py), so a
  failure here means the engine has changed its answer - deliberately or not.
- **p6**: a real P6 export, when one is available outside the repository (see
  conftest.py). Its stored dates are P6's own, so this is the check that the
  engine reproduces P6: every early and late date to the minute, both floats,
  and the critical path. Skipped when there is no such file.

Completed work is left out of both: P6 overwrites a finished activity's early
dates, so there is nothing there to compare against (decisions.md 19).
"""

import pytest

from app.engine.scheduler import schedule
from app.parsing import parse_programme

FIELDS = (
    ("early_start", "early_start_date"),
    ("early_finish", "early_end_date"),
    ("late_start", "late_start_date"),
    ("late_finish", "late_end_date"),
)


@pytest.fixture(params=["demo", "p6"])
def stored(request):
    """A programme with stored dates to check against, parsed."""
    xer = request.getfixturevalue("demo_xer" if request.param == "demo" else "p6_xer")
    return parse_programme(xer)


@pytest.fixture
def computed(stored):
    return schedule(stored)


@pytest.fixture
def unfinished(stored):
    return [a for a in stored.activities.values() if not a.is_complete]


@pytest.mark.parametrize("ours,theirs", FIELDS)
def test_every_date_matches_the_stored_one(computed, unfinished, ours, theirs):
    """Zero tolerance, to the minute, on all four dates."""
    mismatches = [
        (a.task_code, getattr(a.p6, theirs), getattr(computed[a.task_id], ours))
        for a in unfinished
        if getattr(a.p6, theirs) is not None
        and getattr(a.p6, theirs) != getattr(computed[a.task_id], ours)
    ]
    assert mismatches == []


def test_total_float_matches(computed, unfinished):
    mismatches = [
        (a.task_code, a.p6.total_float_hr_cnt, computed[a.task_id].total_float)
        for a in unfinished
        if a.p6.total_float_hr_cnt is not None
        and computed[a.task_id].total_float != a.p6.total_float_hr_cnt
    ]
    assert mismatches == []


def test_free_float_matches(computed, unfinished):
    mismatches = [
        (a.task_code, a.p6.free_float_hr_cnt, computed[a.task_id].free_float)
        for a in unfinished
        if a.p6.free_float_hr_cnt is not None
        and computed[a.task_id].free_float != a.p6.free_float_hr_cnt
    ]
    assert mismatches == []


def test_the_project_finish_is_the_one_recorded(computed, stored):
    """scd_end_date is the stored answer, and it is not an input to the pass."""
    assert computed.project_finish == stored.project.scd_end_date


def test_the_critical_path_is_the_stored_one(computed, unfinished, stored):
    """Critical by total float means float at or under the project's
    threshold, so it is checked against P6's stored float.

    Not against `driving_path_flag`: that is P6's Longest Path column, a
    different set. On Programme A the two happened to coincide; on a later
    export (decision 93) P6 flags 71 activities on the longest path and 55
    are critical by float.
    """
    if stored.project.critical_path_type not in (None, "CT_TotFloat"):
        pytest.skip("critical here is the longest path")
    threshold = stored.project.critical_drtn_hr_cnt or 0.0
    ours = sorted(a.task_code for a in unfinished if computed[a.task_id].is_critical)
    theirs = sorted(
        a.task_code
        for a in unfinished
        if a.p6.total_float_hr_cnt is not None and a.p6.total_float_hr_cnt <= threshold
    )
    assert ours == theirs


def test_rescheduling_an_unchanged_programme_changes_nothing(stored):
    """F9 on an untouched file is a no-op, and every diff relies on it: a
    second pass that moved anything would show movement nobody caused."""
    assert schedule(stored).activities == schedule(stored).activities


def test_in_progress_work_schedules_its_remainder_from_the_data_date(stored, computed):
    """P6 stores the remaining start in early_start_date, not the actual start."""
    active = [a for a in stored.activities.values() if a.status_code == "TK_Active"]
    for a in active:
        assert a.act_start_date < stored.data_date
        assert computed[a.task_id].early_start >= stored.data_date


def test_the_demo_has_the_shape_these_checks_need(demo_xer):
    """So a pass on the demo is not a pass on nothing."""
    demo = parse_programme(demo_xer)
    result = schedule(demo)
    unfinished = [a for a in demo.activities.values() if not a.is_complete]
    assert len(unfinished) == 254
    assert sum(1 for a in unfinished if a.status_code == "TK_Active") == 19
    assert sum(1 for a in unfinished if result[a.task_id].is_critical) == 68
    assert any(result[a.task_id].total_float < 0 for a in unfinished)
