"""Moving an activity in the real programme and reading the impact.

The unit tests prove the move and the diff on networks of three activities.
This proves they survive contact with 432 real ones, 569 relationships and a
calendar carrying 303 exceptions - and that the numbers a planner would check
by hand come out right.
"""

from datetime import datetime

import pytest

from app.engine.diff import diff_schedules
from app.engine.moves import DateMove, apply_move
from app.engine.scheduler import schedule
from app.parsing import parse_programme

CRITICAL = "BSS-3530"
SLACK = "BSS-3420"


@pytest.fixture
def blss(blss_xer):
    return parse_programme(blss_xer)


@pytest.fixture
def baseline(blss):
    return schedule(blss)


@pytest.fixture
def ids(blss):
    return {a.task_code: a.task_id for a in blss.activities.values()}


def move(blss, ids, code, to):
    return schedule(apply_move(blss, DateMove(ids[code], to)).programme)


def test_the_baseline_is_not_disturbed_by_a_move(blss, baseline, ids):
    """Every diff depends on this, so it is worth asserting on the real file."""
    move(blss, ids, SLACK, datetime(2027, 6, 1, 8, 0))
    assert blss.activities[ids[SLACK]].cstr_type is None
    assert schedule(blss).activities == baseline.activities


def test_delaying_the_critical_activity_slips_completion_by_the_same_amount(
    blss, baseline, ids
):
    """BSS-3530 is the critical task; a week of delay is 40 working hours."""
    after = move(blss, ids, CRITICAL, datetime(2027, 11, 22, 8, 0))
    d = diff_schedules(baseline, after, blss)

    assert d.completion_before == datetime(2027, 11, 19, 16, 0)
    assert d.completion_after == datetime(2027, 11, 26, 16, 0)
    assert d.completion_slip_hours == 40.0
    assert d.completion_slip_days == 5.0


def test_delaying_the_critical_path_hands_float_to_everything_else(
    blss, baseline, ids
):
    """The end date moved out, so every other activity gained slack.

    Only the moved activity changes dates; the other 242 change only in float,
    which is why the diff separates having changed from having moved.
    """
    after = move(blss, ids, CRITICAL, datetime(2027, 11, 22, 8, 0))
    d = diff_schedules(baseline, after, blss)

    assert [c.task_code for c in d.moved] == [CRITICAL]
    assert len(d.changes) == 243
    assert d.unchanged == 189
    assert d.float_eroded == ()
    assert d.newly_negative == ()


def test_delaying_within_float_does_not_touch_the_end_date(blss, baseline, ids):
    """BSS-3420 carries 1832 hours of float, so a week of delay is absorbed."""
    assert baseline.by_code(SLACK).total_float == 1832.0
    after = move(blss, ids, SLACK, datetime(2026, 12, 16, 8, 0))
    d = diff_schedules(baseline, after, blss)

    assert not d.completion_moved
    assert d.completion_slip_hours == 0.0
    assert [c.task_code for c in d.changes] == [SLACK]
    assert d.unchanged == 431


def test_the_delay_is_taken_out_of_that_activitys_own_float(blss, baseline, ids):
    after = move(blss, ids, SLACK, datetime(2026, 12, 16, 8, 0))
    d = diff_schedules(baseline, after, blss)

    eroded = d.float_eroded
    assert [c.task_code for c in eroded] == [SLACK]
    assert eroded[0].float_lost == 40.0
    assert eroded[0].total_float_after == 1792.0
    assert not eroded[0].became_critical


def test_dragging_an_activity_to_where_it_already_sits_changes_nothing(
    blss, baseline, ids
):
    """A no-op move must be a no-op across all 432 activities."""
    after = move(blss, ids, SLACK, baseline.by_code(SLACK).early_start)
    d = diff_schedules(baseline, after, blss)

    assert d.changes == ()
    assert d.unchanged == 432
    assert not d.completion_moved


def test_a_move_onto_a_constrained_activity_reports_what_it_displaced(blss, ids):
    """29 activities in BLSS already carry a constraint; none may vanish silently."""
    constrained = next(
        a for a in blss.activities.values() if a.cstr_type and a.cstr_date
    )
    result = apply_move(
        blss, DateMove(constrained.task_id, datetime(2027, 7, 1, 8, 0))
    )
    assert result.replaced_anything
    assert [(r.task_code, r.constraint, r.date) for r in result.replaced] == [
        (constrained.task_code, constrained.cstr_type, constrained.cstr_date)
    ]
