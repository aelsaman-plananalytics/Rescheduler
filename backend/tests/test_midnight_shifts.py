"""Shifts that run to midnight.

P6 has no way to write 24:00, so a shift that runs to the end of the day is
written with a finish of 00:00: a 24-hour calendar is `s|00:00|f|00:00`, and a
night shift is split at midnight into `s|22:00|f|00:00` on one day and
`s|00:00|f|06:00` on the next. Read literally, both finish before they start
and the calendar has no working time at all.
"""

from datetime import datetime

from app.engine.calendars import build_work_calendar
from app.engine.scheduler import schedule
from builders import DATA_DATE, activity, calendar, link, programme

TWENTY_FOUR_HOUR = (
    "(0||CalendarData()((0||DaysOfWeek()("
    + "".join(f"(0||{d}()((0||0(s|00:00|f|00:00)())))" for d in range(1, 8))
    + "))))"
)

# Monday to Friday nights, 22:00-06:00, split at midnight the way P6 writes it.
NIGHTS = (
    "(0||CalendarData()((0||DaysOfWeek()("
    "(0||1()())"
    "(0||2()((0||0(s|22:00|f|00:00)())))"
    "(0||3()((0||0(s|00:00|f|06:00)())(0||1(s|22:00|f|00:00)())))"
    "(0||4()((0||0(s|00:00|f|06:00)())(0||1(s|22:00|f|00:00)())))"
    "(0||5()((0||0(s|00:00|f|06:00)())(0||1(s|22:00|f|00:00)())))"
    "(0||6()((0||0(s|00:00|f|06:00)())(0||1(s|22:00|f|00:00)())))"
    "(0||7()((0||0(s|00:00|f|06:00)())))"
    "))))"
)

MON = datetime(2027, 1, 4)


def test_a_24_hour_calendar_works_every_hour():
    cal = build_work_calendar(calendar(clndr_data=TWENTY_FOUR_HOUR))
    assert cal.hours_per_week == 168
    assert cal.is_working(MON.replace(hour=3))
    assert cal.add_work_hours(MON, 24) == datetime(2027, 1, 5, 0, 0)
    assert cal.add_work_hours(MON, 36) == datetime(2027, 1, 5, 12, 0)
    assert cal.add_work_hours(datetime(2027, 1, 5, 12), -36) == MON
    assert cal.work_hours_between(MON, datetime(2027, 1, 6, 6)) == 54


def test_midnight_is_both_the_end_of_one_day_and_the_start_of_the_next():
    cal = build_work_calendar(calendar(clndr_data=TWENTY_FOUR_HOUR))
    midnight = datetime(2027, 1, 5, 0, 0)
    assert cal.is_shift_end(midnight)
    assert cal.is_shift_start(midnight)
    assert cal.previous_working_finish(midnight) == midnight
    assert cal.next_working_start(midnight) == midnight


def test_a_night_shift_runs_across_midnight():
    cal = build_work_calendar(calendar(clndr_data=NIGHTS))
    assert cal.hours_per_week == 40
    monday_night = MON.replace(hour=22)
    assert cal.next_working_start(MON.replace(hour=12)) == monday_night
    # Two hours before midnight and six after: one full night.
    assert cal.add_work_hours(monday_night, 8) == datetime(2027, 1, 5, 6, 0)
    assert cal.add_work_hours(monday_night, 10) == datetime(2027, 1, 6, 0, 0)
    assert cal.previous_working_finish(datetime(2027, 1, 5, 12)) == datetime(
        2027, 1, 5, 6, 0
    )
    assert cal.work_hours_between(monday_night, datetime(2027, 1, 6, 6)) == 16


def test_a_programme_on_a_24_hour_calendar_schedules():
    p = programme(
        [activity("A", duration=24), activity("B", duration=12)],
        [link("A", "B")],
        calendars={"1": calendar(clndr_data=TWENTY_FOUR_HOUR)},
    )
    s = schedule(p)
    assert s.by_code("A").early_start == DATA_DATE
    assert s.by_code("A").early_finish == datetime(2027, 1, 5, 0, 0)
    assert s.by_code("B").early_start == datetime(2027, 1, 5, 0, 0)
    assert s.by_code("B").early_finish == datetime(2027, 1, 5, 12, 0)
    assert s.by_code("A").total_float == 0
