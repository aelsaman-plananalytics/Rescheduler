"""Moving an activity in the real programme and reading the impact.

The unit tests prove the move and the diff on networks of three activities.
This proves they survive contact with 432 real ones, 569 relationships and a
calendar carrying 303 exceptions - and that the numbers a planner would check
by hand come out right.
"""

from datetime import datetime

import pytest

from app.engine.diff import diff_schedules
from app.engine.edits import Edit, apply_edit
from app.engine.calendars import build_work_calendars
from app.engine.scheduler import schedule
from app.parsing import parse_programme



@pytest.fixture
def programme_a(programme_a_xer):
    return parse_programme(programme_a_xer)


@pytest.fixture
def baseline(programme_a):
    return schedule(programme_a)


@pytest.fixture
def ids(programme_a):
    return {a.task_code: a.task_id for a in programme_a.activities.values()}


@pytest.fixture
def critical(programme_a, baseline):
    """The activity that sets the completion date.

    Derived rather than named. The code it resolves to is a real identifier
    from a client programme and this repository is public - and deriving it
    says what the test actually depends on, which is that this is the
    activity the project finish hangs on, not that it is called anything in
    particular.
    """
    finish = baseline.project_finish
    return next(
        a.task_code
        for a in programme_a.activities.values()
        if baseline[a.task_id].early_finish == finish
        and baseline[a.task_id].is_critical
    )


@pytest.fixture
def slack(programme_a, baseline):
    """An unfinished open end with more float than any delay here will use.

    An open end, so that delaying it cannot push anything downstream and the
    test is about that activity's own float and nothing else. Derived for the
    same reason as `critical`: the code is a real client identifier, and what
    the test depends on is the shape, not the name.
    """
    has_successor = {r.pred_task_id for r in programme_a.relationships}
    return max(
        (
            a
            for a in programme_a.activities.values()
            if not a.is_complete and a.task_id not in has_successor
        ),
        key=lambda a: baseline[a.task_id].total_float or 0.0,
    ).task_code


@pytest.fixture
def a_week_later(programme_a, baseline, slack):
    """One working week past where the slack activity already starts."""
    cals = build_work_calendars(programme_a.calendars)
    a = next(x for x in programme_a.activities.values() if x.task_code == slack)
    cal = cals[a.clndr_id or programme_a.project.clndr_id]
    return cal.add_work_hours(baseline.by_code(slack).early_start, 40.0)


def move(programme_a, ids, code, to):
    return schedule(apply_edit(programme_a, Edit(ids[code], to)).programme)


def test_the_baseline_is_not_disturbed_by_a_move(programme_a, baseline, ids, slack):
    """Every diff depends on this, so it is worth asserting on the real file."""
    move(programme_a, ids, slack, datetime(2027, 6, 1, 8, 0))
    assert programme_a.activities[ids[slack]].cstr_type is None
    assert schedule(programme_a).activities == baseline.activities


def test_delaying_the_critical_activity_slips_completion_by_the_same_amount(
    programme_a, baseline, ids, critical
):
    """A week of delay on the driving activity is 40 working hours."""
    after = move(programme_a, ids, critical, datetime(2027, 11, 22, 8, 0))
    d = diff_schedules(baseline, after, programme_a)

    assert d.completion_before == datetime(2027, 11, 19, 16, 0)
    assert d.completion_after == datetime(2027, 11, 26, 16, 0)
    assert d.completion_slip_hours == 40.0
    assert d.completion_slip_days == 5.0


def test_delaying_the_critical_path_hands_float_to_everything_else(
    programme_a, baseline, ids, critical
):
    """The end date moved out, so every other activity gained slack.

    Only the moved activity changes dates; the other 242 change only in float,
    which is why the diff separates having changed from having moved.
    """
    after = move(programme_a, ids, critical, datetime(2027, 11, 22, 8, 0))
    d = diff_schedules(baseline, after, programme_a)

    assert [c.task_code for c in d.moved] == [critical]
    assert len(d.changes) == 243
    assert d.unchanged == 189
    assert d.float_eroded == ()
    assert d.newly_negative == ()


def test_delaying_within_float_does_not_touch_the_end_date(
    programme_a, baseline, ids, slack, a_week_later
):
    """A delay smaller than the float it has is absorbed, and nothing moves."""
    assert baseline.by_code(slack).total_float > 40.0
    after = move(programme_a, ids, slack, a_week_later)
    d = diff_schedules(baseline, after, programme_a)

    assert not d.completion_moved
    assert d.completion_slip_hours == 0.0
    assert [c.task_code for c in d.changes] == [slack]
    assert d.unchanged == 431


def test_the_delay_is_taken_out_of_that_activitys_own_float(
    programme_a, baseline, ids, slack, a_week_later
):
    after = move(programme_a, ids, slack, a_week_later)
    d = diff_schedules(baseline, after, programme_a)

    eroded = d.float_eroded
    assert [c.task_code for c in eroded] == [slack]
    assert eroded[0].float_lost == 40.0
    assert eroded[0].total_float_after == eroded[0].total_float_before - 40.0
    assert not eroded[0].became_critical


def test_dragging_an_activity_to_where_it_already_sits_changes_nothing(
    programme_a, baseline, ids, slack
):
    """A no-op move must be a no-op across all 432 activities."""
    after = move(programme_a, ids, slack, baseline.by_code(slack).early_start)
    d = diff_schedules(baseline, after, programme_a)

    assert d.changes == ()
    assert d.unchanged == 432
    assert not d.completion_moved


def test_a_move_onto_a_constrained_activity_reports_what_it_displaced(programme_a, ids):
    """29 activities in Programme A already carry a constraint; none may vanish silently."""
    constrained = next(
        a for a in programme_a.activities.values() if a.cstr_type and a.cstr_date
    )
    result = apply_edit(
        programme_a, Edit(constrained.task_id, datetime(2027, 7, 1, 8, 0))
    )
    assert result.replaced_anything
    assert [(r.task_code, r.constraint, r.date) for r in result.replaced] == [
        (constrained.task_code, constrained.cstr_type, constrained.cstr_date)
    ]
