"""The calendar engine on a programme the size of a real one.

Each unfinished activity carries both its early dates and its remaining
duration, and on the activity's own calendar the two have to agree: the span
between the dates is the duration. That holds whoever computed the dates, so
it tests the calendar arithmetic on its own - 254 activities, two calendars,
340 holidays - without needing a schedule to be right first.

The demo's dates are this tool's own (see conftest.py), so a pass here proves
the arithmetic is consistent with itself, in both directions. Real P6 dates
are checked the same way in test_scheduler_stored.py when a real export
is available.
"""

from datetime import date, datetime, time

import pytest

from app.engine.calendars import build_work_calendars, excel_serial_to_date
from app.parsing import parse_programme


@pytest.fixture
def demo(demo_xer):
    return parse_programme(demo_xer)


@pytest.fixture
def calendars(demo):
    return build_work_calendars(demo.calendars)


@pytest.fixture
def unfinished(demo):
    return [
        a
        for a in demo.activities.values()
        if not a.is_complete
        and a.p6.early_start_date
        and a.p6.early_end_date
        and a.remain_drtn_hr_cnt is not None
    ]


def test_the_five_day_week(calendars):
    main = calendars["5100"]
    assert all(len(main.weekday_shifts[day]) == 1 for day in range(5))
    assert main.weekday_shifts[5] == () and main.weekday_shifts[6] == ()
    assert main.hours_per_week == 40.0 == main.week_hr_cnt


def test_the_six_day_week_of_two_shifts(calendars):
    shifts = calendars["5200"]
    assert [len(shifts.weekday_shifts[day]) for day in range(7)] == [2, 2, 2, 2, 2, 2, 0]
    assert [(s.start, s.finish) for s in shifts.weekday_shifts[0]] == [
        (time(7, 0), time(12, 0)),
        (time(13, 0), time(17, 0)),
    ]
    assert shifts.hours_per_week == 54.0


def test_every_exception_is_read(calendars):
    assert len(calendars["5100"].exceptions) == 272
    assert all(shifts == () for shifts in calendars["5100"].exceptions.values())
    assert len(calendars["5200"].exceptions) == 68


def test_the_excel_epoch_lands_on_a_recognisable_holiday(calendars):
    assert excel_serial_to_date(37622) == date(2003, 1, 1)
    assert min(calendars["5100"].exceptions) == date(2003, 1, 1)
    assert max(calendars["5100"].exceptions) == date(2036, 12, 26)


def test_bank_holidays_in_the_scheduling_window_are_non_working(calendars):
    main = calendars["5100"]
    assert not main.is_working_day(date(2027, 3, 26))  # Good Friday
    assert not main.is_working_day(date(2027, 12, 27))  # Christmas, substituted
    assert main.is_working_day(date(2027, 3, 1))


def test_the_sample_is_the_whole_unfinished_programme(unfinished):
    assert len(unfinished) == 254


def test_early_dates_span_the_remaining_duration(calendars, unfinished):
    mismatches = [
        (a.task_code, a.remain_drtn_hr_cnt, span)
        for a in unfinished
        if (
            span := calendars[a.clndr_id].work_hours_between(
                a.p6.early_start_date, a.p6.early_end_date
            )
        )
        != a.remain_drtn_hr_cnt
    ]
    assert mismatches == []


def test_adding_the_remaining_duration_reproduces_the_early_finish(calendars, unfinished):
    mismatches = [
        a.task_code
        for a in unfinished
        if a.task_type == "TT_Task"
        and calendars[a.clndr_id].add_work_hours(a.p6.early_start_date, a.remain_drtn_hr_cnt)
        != a.p6.early_end_date
    ]
    assert mismatches == []


def test_subtracting_it_reproduces_the_early_start(calendars, unfinished):
    """The backward pass depends on this being exact, not merely close."""
    mismatches = [
        a.task_code
        for a in unfinished
        if a.task_type == "TT_Task"
        and calendars[a.clndr_id].add_work_hours(a.p6.early_end_date, -a.remain_drtn_hr_cnt)
        != a.p6.early_start_date
    ]
    assert mismatches == []


def test_late_dates_span_the_same_duration(calendars, unfinished):
    mismatches = [
        a.task_code
        for a in unfinished
        if calendars[a.clndr_id].work_hours_between(a.p6.late_start_date, a.p6.late_end_date)
        != a.remain_drtn_hr_cnt
    ]
    assert mismatches == []


def test_total_float_is_the_gap_between_early_and_late_finish(calendars, unfinished):
    """Finish float (FT_FF), measured on the activity's own calendar."""
    mismatches = [
        (a.task_code, a.p6.total_float_hr_cnt, gap)
        for a in unfinished
        if (
            gap := calendars[a.clndr_id].work_hours_between(
                a.p6.early_end_date, a.p6.late_end_date
            )
        )
        != a.p6.total_float_hr_cnt
        # Negative float runs the other way.
        and -calendars[a.clndr_id].work_hours_between(a.p6.late_end_date, a.p6.early_end_date)
        != a.p6.total_float_hr_cnt
    ]
    assert mismatches == []


def test_start_milestones_and_work_begin_at_the_start_of_a_work_period(calendars, demo):
    starts = [
        (a, a.p6.early_start_date)
        for a in demo.activities.values()
        if a.task_type in ("TT_Task", "TT_Mile") and not a.is_complete and a.p6.early_start_date
    ]
    assert starts
    for a, start in starts:
        assert calendars[a.clndr_id].next_working_start(start) == start, a.task_code


def test_the_data_date_is_midnight_before_a_working_day(demo, calendars):
    """The forward pass starts here, and midnight is not working time."""
    assert demo.data_date == datetime(2027, 3, 1, 0, 0)
    assert not calendars["5100"].is_working(demo.data_date)
    assert calendars["5100"].next_working_start(demo.data_date) == datetime(2027, 3, 1, 8, 0)
