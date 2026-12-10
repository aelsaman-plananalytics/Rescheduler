"""What a fourth real programme exposed (decision 93), pinned down on small
synthetic networks so it stays fixed without the programme in the repository.

All three were found by rescheduling that export unchanged and comparing every
date and float against P6's own. Before: 450 of its 533 unfinished activities
had the wrong float. After: none.

The synthetic calendar runs Monday to Friday, 08:00 to 16:00; the data date is
Monday 4 January 2027.
"""

from dataclasses import replace
from datetime import datetime, time

from app.engine.calendars import build_work_calendars
from app.engine.scheduler import schedule
from builders import activity, calendar, link, programme

SPLIT_SHIFT_ONE_DIGIT = (
    "(0||CalendarData()((0||DaysOfWeek()("
    "(0||1()())"
    + "".join(
        f"(0||{d}()((0||0(s|8:00|f|12:00)())(0||1(s|13:00|f|17:00)())))" for d in range(2, 7)
    )
    + "(0||7()())))))"
)


# -- a shift written "8:00" ----------------------------------------------


def test_a_one_digit_hour_is_read_not_dropped():
    """P6 wrote "8:00", which is not ISO; the morning shift used to vanish
    without a word, halving the calendar."""
    cal = build_work_calendars({"1": calendar(clndr_data=SPLIT_SHIFT_ONE_DIGIT)})["1"]
    assert [(s.start, s.finish) for s in cal.weekday_shifts[0]] == [
        (time(8, 0), time(12, 0)),
        (time(13, 0), time(17, 0)),
    ]
    assert cal.hours_per_week == 40.0


def test_work_on_that_calendar_starts_in_the_morning():
    prog = replace(
        programme([activity("A", duration=16)]),
        calendars={"1": calendar(clndr_data=SPLIT_SHIFT_ONE_DIGIT)},
    )
    a = schedule(prog)["A"]
    assert a.early_start == datetime(2027, 1, 4, 8, 0)
    assert a.early_finish == datetime(2027, 1, 5, 17, 0)


# -- a finish constraint after the working day ---------------------------


def test_a_task_constrained_to_finish_after_hours_finishes_at_the_end_of_that_day():
    """Eight hours back from 17:00 is 08:00, and eight forward ends at 16:00."""
    held = activity("A", duration=8, cstr_type="CS_MEOA", cstr_date=datetime(2027, 1, 6, 17, 0))
    assert schedule(programme([held]))["A"].early_finish == datetime(2027, 1, 6, 16, 0)


def test_a_milestone_constrained_the_same_way_still_moves_to_the_next_morning():
    """No duration to count back, so it starts at 17:00 and rolls forward."""
    held = replace(
        activity("M", 0, "TT_FinMile"), cstr_type="CS_MEOA", cstr_date=datetime(2027, 1, 6, 17, 0)
    )
    assert schedule(programme([held]))["M"].early_finish == datetime(2027, 1, 7, 8, 0)


# -- a level of effort hung on its predecessors --------------------------


def loe_programme():
    """L tracks A to B: started with A, finished with B, nothing after it.
    B must be done by a date well before LONG ends the programme, so its late
    finish - and L's - is that date, not the programme's end."""
    return programme(
        [
            activity("A", duration=16),
            activity("B", duration=16),
            activity("C", duration=8, cstr_type="CS_MEOB", cstr_date=datetime(2027, 1, 15, 16, 0)),
            activity("LONG", duration=160),
            activity("L", duration=32, task_type="TT_LOE"),
        ],
        [
            link("A", "B"),
            link("B", "C"),
            link("A", "L", "PR_SS"),
            link("B", "L", "PR_FF"),
            link("A", "LONG"),
        ],
    )


def test_a_level_of_effort_finishes_late_where_the_work_it_tracks_does():
    """Its late finish follows its finish-to-finish predecessor's, not the end
    of the programme an open end would run to."""
    result = schedule(loe_programme())
    assert result["L"].late_finish == result["B"].late_finish
    assert result["L"].late_finish < result.project_finish
    assert result["L"].total_float == result["B"].total_float


def test_a_level_of_effort_with_nothing_after_it_has_no_free_float():
    assert schedule(loe_programme())["L"].free_float == 0.0
