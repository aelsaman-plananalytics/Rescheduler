"""Moving an activity in a programme the size of a real one, and reading the
impact.

The unit tests prove the move and the diff on networks of three activities.
This proves they hold on 346, with 518 relationships, two calendars and work
in progress - and that the numbers a planner would check by hand come out
right.
"""

import pytest

from app.engine.calendars import build_work_calendars
from app.engine.diff import diff_schedules
from app.engine.edits import Edit, apply_edit
from app.engine.scheduler import schedule
from app.parsing import parse_programme


@pytest.fixture
def demo(demo_xer):
    return parse_programme(demo_xer)


@pytest.fixture
def baseline(demo):
    return schedule(demo)


@pytest.fixture
def calendars(demo):
    return build_work_calendars(demo.calendars)


@pytest.fixture
def critical(demo, baseline):
    """The activity the completion date hangs on: the last one, with nothing
    after it for a delay to push."""
    has_successor = {r.pred_task_id for r in demo.relationships}
    return next(
        a
        for a in demo.activities.values()
        if baseline[a.task_id].early_finish == baseline.project_finish
        and baseline[a.task_id].is_critical
        and a.task_id not in has_successor
    )


@pytest.fixture
def slack(demo, baseline):
    """Unstarted work with the most free float: delaying it inside that float
    can move nothing downstream, so the test is about its own float alone."""
    return max(
        (
            a
            for a in demo.activities.values()
            if a.task_type == "TT_Task" and not a.is_started and not a.cstr_type
        ),
        key=lambda a: baseline[a.task_id].free_float or 0.0,
    )


def week_later(calendars, demo, activity, moment):
    return calendars[activity.clndr_id or demo.project.clndr_id].add_work_hours(moment, 40.0)


def move(demo, activity, to):
    return schedule(apply_edit(demo, Edit(activity.task_id, to, constraint="CS_MSOA")).programme)


def test_the_baseline_is_not_disturbed_by_a_move(demo, baseline, slack, calendars):
    """Every diff depends on this."""
    move(demo, slack, week_later(calendars, demo, slack, baseline[slack.task_id].early_start))
    assert demo.activities[slack.task_id].cstr_type is None
    assert schedule(demo).activities == baseline.activities


def test_delaying_the_critical_activity_slips_completion_by_the_same_amount(
    demo, baseline, critical, calendars
):
    """A week of delay on the driving activity is 40 working hours."""
    later = week_later(calendars, demo, critical, baseline[critical.task_id].early_start)
    d = diff_schedules(baseline, move(demo, critical, later), demo)

    assert d.completion_before == baseline.project_finish
    assert d.completion_slip_hours == 40.0
    assert d.completion_slip_days == 5.0


def test_delaying_the_critical_path_hands_float_to_everything_else(
    demo, baseline, critical, calendars
):
    """Only the moved activity changes dates; everything unfinished gains the
    week as float, which is why the diff separates changed from moved."""
    later = week_later(calendars, demo, critical, baseline[critical.task_id].early_start)
    d = diff_schedules(baseline, move(demo, critical, later), demo)

    unfinished = sum(1 for a in demo.activities.values() if not a.is_complete)
    assert [c.task_code for c in d.moved] == [critical.task_code]
    assert len(d.changes) == unfinished
    assert d.unchanged == len(demo.activities) - unfinished
    assert d.float_eroded == ()
    assert d.newly_negative == ()


def test_delaying_within_free_float_moves_nothing_else(demo, baseline, slack, calendars):
    assert baseline[slack.task_id].free_float >= 40.0
    later = week_later(calendars, demo, slack, baseline[slack.task_id].early_start)
    d = diff_schedules(baseline, move(demo, slack, later), demo)

    assert not d.completion_moved
    assert d.completion_slip_hours == 0.0
    assert [c.task_code for c in d.moved] == [slack.task_code]


def test_the_delay_is_taken_out_of_that_activitys_own_float(demo, baseline, slack, calendars):
    later = week_later(calendars, demo, slack, baseline[slack.task_id].early_start)
    d = diff_schedules(baseline, move(demo, slack, later), demo)

    eroded = d.float_eroded
    assert [c.task_code for c in eroded] == [slack.task_code]
    assert eroded[0].float_lost == 40.0
    assert eroded[0].total_float_after == eroded[0].total_float_before - 40.0
    assert not eroded[0].became_critical


def test_dragging_an_activity_to_where_it_already_sits_changes_nothing(demo, baseline, slack):
    """A no-op move must be a no-op across the whole programme."""
    d = diff_schedules(baseline, move(demo, slack, baseline[slack.task_id].early_start), demo)
    assert d.changes == ()
    assert d.unchanged == len(demo.activities)
    assert not d.completion_moved


def test_a_move_onto_a_constrained_activity_reports_what_it_displaced(demo, baseline):
    constrained = next(
        a for a in demo.activities.values() if a.cstr_type == "CS_MSOA" and a.cstr_date
    )
    later = baseline[constrained.task_id].early_start
    result = apply_edit(demo, Edit(constrained.task_id, later, constraint="CS_MSO"))
    assert result.replaced_anything
    assert [(r.task_code, r.constraint, r.date) for r in result.replaced] == [
        (constrained.task_code, constrained.cstr_type, constrained.cstr_date)
    ]
