"""The CPM pass against P6's own stored results, on the real programme.

Phase 2 validated the calendar this way and found three documented surprises.
This does the same for the scheduler: 432 activities, 569 relationships of all
four types, 29 constraints, 20 in progress and 189 complete, compared against
what P6 itself wrote into the file.

The comparison covers the 243 unfinished activities. Completed work is left out
deliberately - P6 overwrites its early dates with the data date, so there is
nothing there to compare against (decisions.md 19).
"""

from datetime import datetime

import pytest

from app.engine.scheduler import schedule
from app.parsing import parse_programme

FIELDS = (
    ("early_start", "early_start_date"),
    ("early_finish", "early_end_date"),
    ("late_start", "late_start_date"),
    ("late_finish", "late_end_date"),
)


@pytest.fixture
def programme_a(programme_a_xer):
    return parse_programme(programme_a_xer)


@pytest.fixture
def computed(programme_a):
    return schedule(programme_a)


@pytest.fixture
def unfinished(programme_a):
    return [a for a in programme_a.activities.values() if not a.is_complete]


def test_the_sample_is_the_whole_unfinished_programme(unfinished):
    assert len(unfinished) == 243


@pytest.mark.parametrize("ours,theirs", FIELDS)
def test_every_date_matches_p6(computed, unfinished, ours, theirs):
    """Zero tolerance, to the hour, on all four dates."""
    mismatches = [
        (a.task_code, getattr(a.p6, theirs), getattr(computed[a.task_id], ours))
        for a in unfinished
        if getattr(a.p6, theirs) is not None
        and getattr(a.p6, theirs) != getattr(computed[a.task_id], ours)
    ]
    assert mismatches == []


def test_total_float_matches_p6(computed, unfinished):
    mismatches = [
        (a.task_code, a.p6.total_float_hr_cnt, computed[a.task_id].total_float)
        for a in unfinished
        if a.p6.total_float_hr_cnt is not None
        and computed[a.task_id].total_float != a.p6.total_float_hr_cnt
    ]
    assert mismatches == []


def test_free_float_matches_p6(computed, unfinished):
    mismatches = [
        (a.task_code, a.p6.free_float_hr_cnt, computed[a.task_id].free_float)
        for a in unfinished
        if a.p6.free_float_hr_cnt is not None
        and computed[a.task_id].free_float != a.p6.free_float_hr_cnt
    ]
    assert mismatches == []


def test_the_project_finish_is_the_date_p6_recorded(computed, programme_a):
    """scd_end_date is P6's own answer, and it is not an input to the pass."""
    assert computed.project_finish == datetime(2027, 11, 19, 16, 0)
    assert computed.project_finish == programme_a.project.scd_end_date


def test_the_critical_path_is_the_one_p6_flagged(computed, unfinished):
    """critical_path_type is CT_TotFloat, so critical means total float <= 0."""
    ours = sorted(a.task_code for a in unfinished if computed[a.task_id].is_critical)
    theirs = sorted(a.task_code for a in unfinished if a.p6.driving_path_flag)
    assert ours == theirs
    assert len(ours) == 2


def test_rescheduling_an_unchanged_programme_changes_nothing(programme_a):
    """F9 on an untouched file is a no-op, and the diff in Phase 5 relies on it.

    If a second pass moved anything, every what-if comparison would show
    phantom movement that the user did not cause.
    """
    first = schedule(programme_a)
    second = schedule(programme_a)
    assert first.activities == second.activities


def test_in_progress_work_schedules_its_remainder_from_the_data_date(programme_a, computed):
    """P6 stores the remaining start in early_start_date, not the actual start."""
    active = [a for a in programme_a.activities.values() if a.status_code == "TK_Active"]
    assert len(active) == 20
    for a in active:
        assert a.act_start_date < programme_a.data_date
        assert computed[a.task_id].early_start >= programme_a.data_date
