"""The calendar engine, in isolation."""

from datetime import date, datetime, time

import pytest

from app.engine.calendars import (
    CalendarError,
    Shift,
    WorkCalendar,
    build_work_calendar,
    build_work_calendars,
    excel_serial_to_date,
)
from app.parsing.model import Calendar as CalendarRecord

NINE_TO_FIVE = Shift(time(8, 0), time(16, 0))


def calendar(
    weekday_shifts=None, exceptions=None, name="Test", clndr_id="1"
) -> WorkCalendar:
    """A Monday-to-Friday 08:00-16:00 calendar unless told otherwise."""
    if weekday_shifts is None:
        weekday_shifts = {day: (NINE_TO_FIVE,) for day in range(5)}
        weekday_shifts.update({5: (), 6: ()})
    return WorkCalendar(
        clndr_id=clndr_id,
        clndr_name=name,
        weekday_shifts=weekday_shifts,
        exceptions=exceptions or {},
    )


def record(clndr_data: str, clndr_id="900", base=None) -> CalendarRecord:
    return CalendarRecord(
        clndr_id=clndr_id,
        clndr_name=f"Calendar {clndr_id}",
        clndr_type="CA_Base",
        base_clndr_id=base,
        proj_id=None,
        day_hr_cnt=8.0,
        week_hr_cnt=40.0,
        month_hr_cnt=172.0,
        year_hr_cnt=2000.0,
        clndr_data=clndr_data,
    )


# 2027-01-04 is a Monday, 2027-01-08 a Friday, 2027-01-09 a Saturday.
MONDAY = date(2027, 1, 4)
FRIDAY = date(2027, 1, 8)
SATURDAY = date(2027, 1, 9)


def test_excel_serials():
    """Excel's epoch is 1899-12-30, because it thinks 1900 was a leap year."""
    assert excel_serial_to_date(37622) == date(2003, 1, 1)
    assert excel_serial_to_date("45000") == date(2023, 3, 15)


def test_shift_hours():
    assert NINE_TO_FIVE.hours == 8.0
    assert Shift(time(8, 0), time(12, 30)).hours == 4.5


def test_weekend_is_not_working():
    cal = calendar()
    assert cal.is_working_day(MONDAY)
    assert not cal.is_working_day(SATURDAY)


def test_an_exception_overrides_the_weekday():
    cal = calendar(exceptions={MONDAY: ()})
    assert not cal.is_working_day(MONDAY)


def test_a_working_exception_replaces_that_day_s_shifts():
    cal = calendar(exceptions={SATURDAY: (Shift(time(8, 0), time(12, 0)),)})
    assert cal.is_working_day(SATURDAY)
    assert cal.work_hours_between(
        datetime(2027, 1, 9, 0, 0), datetime(2027, 1, 10, 0, 0)
    ) == 4.0


def test_a_shift_finish_is_not_itself_working_time():
    cal = calendar()
    assert cal.is_working(datetime(2027, 1, 4, 15, 59))
    assert not cal.is_working(datetime(2027, 1, 4, 16, 0))
    assert cal.is_working(datetime(2027, 1, 4, 8, 0))
    assert not cal.is_working(datetime(2027, 1, 4, 7, 59))


# -- the boundary convention ------------------------------------------------


def test_work_that_fills_a_shift_ends_at_the_shift_end():
    """Eight hours from Monday 08:00 is Monday 16:00, not Tuesday 08:00.

    This is the off-by-a-shift error that separates a finish milestone from its
    successor's start, and it is the single most load-bearing line in here.
    """
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 8) == datetime(
        2027, 1, 4, 16, 0
    )


def test_the_next_start_after_a_shift_end_is_the_next_morning():
    cal = calendar()
    assert cal.next_working_start(datetime(2027, 1, 4, 16, 0)) == datetime(
        2027, 1, 5, 8, 0
    )


def test_nine_hours_crosses_into_the_next_day():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 9) == datetime(
        2027, 1, 5, 9, 0
    )


def test_a_full_week_lands_on_friday_evening():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 40) == datetime(
        2027, 1, 8, 16, 0
    )


def test_adding_across_a_weekend():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 8, 8, 0), 16) == datetime(
        2027, 1, 11, 16, 0
    )


def test_adding_skips_an_exception_day():
    cal = calendar(exceptions={date(2027, 1, 5): ()})
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 16) == datetime(
        2027, 1, 6, 16, 0
    )


def test_starting_in_non_working_time_moves_forward_first():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 9, 10, 0), 8) == datetime(
        2027, 1, 11, 16, 0
    )


def test_zero_hours_does_not_move_or_normalise():
    """A milestone sits where the logic put it; normalising here would hide a bug."""
    cal = calendar()
    saturday = datetime(2027, 1, 9, 10, 0)
    assert cal.add_work_hours(saturday, 0) == saturday


def test_fractional_hours():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 0.5) == datetime(
        2027, 1, 4, 8, 30
    )


# -- backwards --------------------------------------------------------------


def test_subtracting_mirrors_adding():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 4, 16, 0), -8) == datetime(
        2027, 1, 4, 8, 0
    )


def test_subtracting_across_a_weekend():
    cal = calendar()
    assert cal.add_work_hours(datetime(2027, 1, 11, 16, 0), -16) == datetime(
        2027, 1, 8, 8, 0
    )


def test_previous_working_finish_at_a_shift_start():
    cal = calendar()
    assert cal.previous_working_finish(datetime(2027, 1, 5, 8, 0)) == datetime(
        2027, 1, 4, 16, 0
    )


def test_round_trip_forwards_then_back():
    cal = calendar()
    start = datetime(2027, 1, 4, 8, 0)
    for hours in (1, 7.5, 8, 9, 40, 232):
        assert cal.add_work_hours(cal.add_work_hours(start, hours), -hours) == start


# -- counting ---------------------------------------------------------------


def test_work_hours_between_one_shift():
    cal = calendar()
    assert (
        cal.work_hours_between(datetime(2027, 1, 4, 8, 0), datetime(2027, 1, 4, 16, 0))
        == 8.0
    )


def test_work_hours_between_ignores_non_working_time():
    cal = calendar()
    assert (
        cal.work_hours_between(datetime(2027, 1, 8, 16, 0), datetime(2027, 1, 11, 8, 0))
        == 0.0
    )


def test_work_hours_between_a_working_week():
    cal = calendar()
    assert (
        cal.work_hours_between(datetime(2027, 1, 4, 8, 0), datetime(2027, 1, 8, 16, 0))
        == 40.0
    )


def test_work_hours_between_is_signed():
    cal = calendar()
    a, b = datetime(2027, 1, 4, 8, 0), datetime(2027, 1, 4, 16, 0)
    assert cal.work_hours_between(b, a) == -8.0
    assert cal.work_hours_between(a, a) == 0.0


def test_counting_agrees_with_adding():
    cal = calendar()
    start = datetime(2027, 1, 4, 8, 0)
    for hours in (1, 8, 9, 40, 172):
        assert cal.work_hours_between(start, cal.add_work_hours(start, hours)) == hours


# -- several shifts in a day ------------------------------------------------


def test_a_lunch_break_is_skipped():
    split = (Shift(time(8, 0), time(12, 0)), Shift(time(13, 0), time(17, 0)))
    cal = calendar(weekday_shifts={day: split for day in range(5)} | {5: (), 6: ()})
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 4) == datetime(
        2027, 1, 4, 12, 0
    )
    assert cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 5) == datetime(
        2027, 1, 4, 14, 0
    )
    assert (
        cal.work_hours_between(datetime(2027, 1, 4, 8, 0), datetime(2027, 1, 4, 17, 0))
        == 8.0
    )


def test_next_working_start_inside_a_lunch_break():
    split = (Shift(time(8, 0), time(12, 0)), Shift(time(13, 0), time(17, 0)))
    cal = calendar(weekday_shifts={day: split for day in range(5)} | {5: (), 6: ()})
    assert cal.next_working_start(datetime(2027, 1, 4, 12, 30)) == datetime(
        2027, 1, 4, 13, 0
    )


# -- building from records --------------------------------------------------

FIVE_DAY_DATA = (
    "(0||CalendarData()("
    "(0||DaysOfWeek()("
    "(0||1()())"
    "(0||2()((0||0(s|08:00|f|16:00)())))"
    "(0||3()((0||0(s|08:00|f|16:00)())))"
    "(0||4()((0||0(s|08:00|f|16:00)())))"
    "(0||5()((0||0(s|08:00|f|16:00)())))"
    "(0||6()((0||0(s|08:00|f|16:00)())))"
    "(0||7()())"
    "))"
    "(0||Exceptions()((0||0(d|46388)())))"
    "))"
)


def test_p6_day_numbering_maps_to_python_weekdays():
    """P6 counts 1-7 from Sunday; Python counts 0-6 from Monday."""
    cal = build_work_calendar(record(FIVE_DAY_DATA))
    assert cal.weekday_shifts[0] == (NINE_TO_FIVE,)  # Monday
    assert cal.weekday_shifts[4] == (NINE_TO_FIVE,)  # Friday
    assert cal.weekday_shifts[5] == ()  # Saturday
    assert cal.weekday_shifts[6] == ()  # Sunday
    assert cal.hours_per_week == 40.0


def test_exceptions_are_converted_from_excel_serials():
    cal = build_work_calendar(record(FIVE_DAY_DATA))
    assert excel_serial_to_date(46388) in cal.exceptions
    assert cal.exceptions[excel_serial_to_date(46388)] == ()


def test_a_calendar_inherits_its_base_work_week():
    base = build_work_calendar(record(FIVE_DAY_DATA, clndr_id="900"))
    own = record("(0||CalendarData()((0||Exceptions()((0||0(d|46389)())))))", "901", "900")
    derived = build_work_calendar(own, base)
    assert derived.weekday_shifts == base.weekday_shifts
    assert excel_serial_to_date(46389) in derived.exceptions


def test_base_exceptions_are_layered_under_the_calendar_s_own():
    base = build_work_calendar(record(FIVE_DAY_DATA, clndr_id="900"))
    own = record(
        "(0||CalendarData()((0||Exceptions()("
        "(0||0(d|46388)((0||0(s|08:00|f|12:00)())))"
        ")))) ",
        "901",
        "900",
    )
    derived = build_work_calendar(own, base)
    # The base marks this day non-working; the derived calendar works a half day.
    assert derived.exceptions[excel_serial_to_date(46388)] == (
        Shift(time(8, 0), time(12, 0)),
    )


def test_build_work_calendars_resolves_bases_in_any_order():
    records = {
        "901": record("(0||CalendarData()())", "901", "900"),
        "900": record(FIVE_DAY_DATA, "900"),
    }
    built = build_work_calendars(records)
    assert built["901"].weekday_shifts == built["900"].weekday_shifts


def test_a_base_calendar_cycle_does_not_recurse_forever():
    """P6 does not produce these; a hand-edited file could."""
    records = {
        "900": record(FIVE_DAY_DATA, "900", base="901"),
        "901": record("(0||CalendarData()())", "901", base="900"),
    }
    built = build_work_calendars(records)
    assert set(built) == {"900", "901"}


def test_a_calendar_with_no_working_time_raises_rather_than_hanging():
    cal = calendar(weekday_shifts={day: () for day in range(7)}, name="Empty")
    with pytest.raises(CalendarError):
        cal.add_work_hours(datetime(2027, 1, 4, 8, 0), 1)
    with pytest.raises(CalendarError):
        cal.next_working_start(datetime(2027, 1, 4, 8, 0))
