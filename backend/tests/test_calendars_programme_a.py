"""The calendar engine against P6's own stored results.

This is Phase 4's method applied early, and it works because P6's stored dates
and durations already constrain each other: for every unfinished activity, the
span between P6's early dates must equal P6's remaining duration, measured on
P6's calendar. Nothing here needs a CPM pass - it tests the calendar alone,
against 243 real activities and 303 real exceptions.

If the work week, an exception, the Excel epoch or the boundary convention is
wrong, these fail.
"""

from datetime import date, datetime

import pytest

from app.engine.calendars import build_work_calendars, excel_serial_to_date
from app.parsing import parse_programme


@pytest.fixture
def programme_a(programme_a_xer):
    return parse_programme(programme_a_xer)


@pytest.fixture
def programme_a_calendar(programme_a):
    return build_work_calendars(programme_a.calendars)["1184"]


@pytest.fixture
def unfinished(programme_a):
    """The 243 activities carrying both stored early dates and a duration."""
    return [
        a
        for a in programme_a.activities.values()
        if not a.is_complete
        and a.p6.early_start_date
        and a.p6.early_end_date
        and a.remain_drtn_hr_cnt is not None
    ]


def test_the_work_week_is_monday_to_friday(programme_a_calendar):
    assert [sorted(programme_a_calendar.weekday_shifts[day]) for day in range(5)] == [
        [s] for s in (programme_a_calendar.weekday_shifts[0])
    ] * 5
    assert programme_a_calendar.weekday_shifts[5] == ()
    assert programme_a_calendar.weekday_shifts[6] == ()
    assert programme_a_calendar.hours_per_week == 40.0
    assert programme_a_calendar.hours_per_week == programme_a_calendar.week_hr_cnt


def test_every_exception_is_read(programme_a_calendar):
    assert len(programme_a_calendar.exceptions) == 303
    assert all(shifts == () for shifts in programme_a_calendar.exceptions.values())


def test_the_excel_epoch_lands_on_a_recognisable_holiday(programme_a_calendar):
    """Serial 37622 is the first exception, and it should be New Year's Day."""
    assert excel_serial_to_date(37622) == date(2003, 1, 1)
    assert date(2003, 1, 1) in programme_a_calendar.exceptions
    assert min(programme_a_calendar.exceptions) == date(2003, 1, 1)
    assert max(programme_a_calendar.exceptions) == date(2036, 1, 1)


def test_christmas_in_the_scheduling_window_is_non_working(programme_a_calendar):
    assert not programme_a_calendar.is_working_day(date(2026, 12, 25))
    assert not programme_a_calendar.is_working_day(date(2027, 12, 27))


def test_the_sample_count_is_what_the_profile_says(unfinished):
    assert len(unfinished) == 243


def test_p6_early_dates_span_p6_remaining_duration(programme_a_calendar, unfinished):
    """The core check: 243 activities, zero tolerance."""
    mismatches = [
        (a.task_code, a.remain_drtn_hr_cnt, span)
        for a in unfinished
        if (
            span := programme_a_calendar.work_hours_between(
                a.p6.early_start_date, a.p6.early_end_date
            )
        )
        != a.remain_drtn_hr_cnt
    ]
    assert mismatches == []


def test_adding_the_remaining_duration_reproduces_p6_early_finish(
    programme_a_calendar, unfinished
):
    mismatches = [
        (a.task_code, a.p6.early_end_date, computed)
        for a in unfinished
        if (
            computed := programme_a_calendar.add_work_hours(
                a.p6.early_start_date, a.remain_drtn_hr_cnt
            )
        )
        != a.p6.early_end_date
    ]
    assert mismatches == []


def test_subtracting_it_reproduces_p6_early_start(programme_a_calendar, unfinished):
    """The backward pass will depend on this being exact, not merely close."""
    mismatches = [
        (a.task_code, a.p6.early_start_date, computed)
        for a in unfinished
        if (
            computed := programme_a_calendar.add_work_hours(
                a.p6.early_end_date, -a.remain_drtn_hr_cnt
            )
        )
        != a.p6.early_start_date
    ]
    assert mismatches == []


def test_p6_late_dates_span_the_same_duration(programme_a_calendar, programme_a):
    activities = [
        a
        for a in programme_a.activities.values()
        if not a.is_complete
        and a.p6.late_start_date
        and a.p6.late_end_date
        and a.remain_drtn_hr_cnt is not None
    ]
    assert len(activities) == 243
    mismatches = [
        a.task_code
        for a in activities
        if programme_a_calendar.work_hours_between(a.p6.late_start_date, a.p6.late_end_date)
        != a.remain_drtn_hr_cnt
    ]
    assert mismatches == []


def test_total_float_is_the_gap_between_early_and_late_finish(programme_a_calendar, programme_a):
    """Confirms finish float (FT_FF), measured on the activity's own calendar."""
    activities = [
        a
        for a in programme_a.activities.values()
        if a.p6.early_end_date and a.p6.late_end_date and a.p6.total_float_hr_cnt is not None
    ]
    assert len(activities) == 243
    mismatches = [
        (a.task_code, a.p6.total_float_hr_cnt, gap)
        for a in activities
        if (
            gap := programme_a_calendar.work_hours_between(
                a.p6.early_end_date, a.p6.late_end_date
            )
        )
        != a.p6.total_float_hr_cnt
    ]
    assert mismatches == []


def test_a_finish_milestone_does_not_always_sit_at_a_shift_end(programme_a, programme_a_calendar):
    """17 of the 44 unfinished finish milestones sit at 08:00, not 16:00.

    "Finish milestones sit at the end of a work period" is the usual shorthand
    and it is wrong. A finish milestone sits where its driver puts it, and the
    driver is not always a shift end:

    - a CS_MEOA constraint whose cstr_date carries its own time of day,
    - the data date, normalised to the first working instant after it,
    - or a predecessor's finish, which is where 16:00 actually comes from.

    Phase 3 must reproduce all three. A forward pass that rounds every finish
    milestone to 16:00 would move 17 activities in this programme alone.
    """
    data_date_start = programme_a_calendar.next_working_start(programme_a.data_date)
    milestones = [
        a
        for a in programme_a.activities.values()
        if a.task_type == "TT_FinMile" and not a.is_complete and a.p6.early_end_date
    ]
    assert len(milestones) == 44

    by_cause = {"constraint": 0, "data date": 0, "shift end": 0}
    unexplained = []
    for a in milestones:
        finish = a.p6.early_end_date
        if a.cstr_type == "CS_MEOA" and a.cstr_date == finish:
            by_cause["constraint"] += 1
        elif finish == data_date_start:
            by_cause["data date"] += 1
        elif any(
            finish.time() == shift.finish
            for shift in programme_a_calendar.shifts_on(finish.date())
        ):
            by_cause["shift end"] += 1
        else:
            unexplained.append((a.task_code, finish, a.cstr_type, a.cstr_date))

    assert unexplained == []
    assert by_cause == {"constraint": 11, "data date": 8, "shift end": 25}


def test_start_milestones_sit_at_the_start_of_a_work_period(programme_a, programme_a_calendar):
    starts = [
        a.p6.early_start_date
        for a in programme_a.activities.values()
        if a.task_type == "TT_Mile" and not a.is_complete and a.p6.early_start_date
    ]
    assert starts
    for start in starts:
        assert programme_a_calendar.next_working_start(start) == start


def test_the_data_date_is_midnight_before_a_working_day(programme_a, programme_a_calendar):
    """The forward pass starts here, and midnight is not working time."""
    assert programme_a.data_date == datetime(2026, 12, 1, 0, 0)
    assert not programme_a_calendar.is_working(programme_a.data_date)
    assert programme_a_calendar.next_working_start(programme_a.data_date) == datetime(
        2026, 12, 1, 8, 0
    )
