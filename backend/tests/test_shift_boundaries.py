"""The four things Programme C's last two dozen mismatches settled.

All four are the same question asked in different places: a date lands on a
boundary - a shift start, a shift end, or outside working time altogether -
and something has to decide which way it moves. Guessing is how `_as_finish`
came to be wrong once already, so each of these waited for a measurement.
"""

from datetime import datetime

from app.engine.calendars import build_work_calendars
from app.engine.scheduler import schedule
from tests.builders import activity, calendar, link, programme

# Monday to Friday, 08:00-12:00 and 13:00-17:00: an eight-hour day that ends
# an hour after the default calendar's does.
LATE_FINISHING_DAY = (
    "(0||CalendarData()("
    "(0||DaysOfWeek()("
    "(0||1()())"
    "(0||2()((0||0(s|08:00|f|12:00)())(0||0(s|13:00|f|17:00)())))"
    "(0||3()((0||0(s|08:00|f|12:00)())(0||0(s|13:00|f|17:00)())))"
    "(0||4()((0||0(s|08:00|f|12:00)())(0||0(s|13:00|f|17:00)())))"
    "(0||5()((0||0(s|08:00|f|12:00)())(0||0(s|13:00|f|17:00)())))"
    "(0||6()((0||0(s|08:00|f|12:00)())(0||0(s|13:00|f|17:00)())))"
    "(0||7()())"
    "))))"
)


def two_calendars():
    return {
        "1": calendar("1"),
        "2": calendar("2", clndr_data=LATE_FINISHING_DAY),
    }


class TestAFinishConstraintInNonWorkingTime:
    """Decision 69 left this open on purpose and Programme C answers it.

    Eight of its finish milestones carry a `CS_MEOA` written at 17:00 on a
    calendar whose day ends at 16:00. P6 puts every one on the next working
    morning - forward, the same direction a start constraint in non-working
    time is moved, and by sixty-three hours where the next working morning is
    after a weekend.
    """

    def test_an_evening_constraint_rolls_to_the_next_morning(self):
        result = schedule(
            programme(
                [
                    activity(
                        "MILE",
                        duration=0.0,
                        task_type="TT_FinMile",
                        cstr_type="CS_MEOA",
                        cstr_date=datetime(2027, 1, 5, 17, 0),
                    )
                ]
            )
        )
        assert result["MILE"].early_finish == datetime(2027, 1, 6, 8, 0)
        assert result["MILE"].early_start == datetime(2027, 1, 6, 8, 0)

    def test_a_friday_evening_constraint_crosses_the_weekend(self):
        result = schedule(
            programme(
                [
                    activity(
                        "MILE",
                        duration=0.0,
                        task_type="TT_FinMile",
                        cstr_type="CS_MEOA",
                        cstr_date=datetime(2027, 1, 8, 17, 0),
                    )
                ]
            )
        )
        assert result["MILE"].early_finish == datetime(2027, 1, 11, 8, 0)

    def test_a_constraint_already_at_the_end_of_a_shift_stays(self):
        """Decision 72's two `CS_MEOA` dates land on a valid 16:00 and P6
        leaves them there. Rolling every finish constraint forward would have
        moved both."""
        result = schedule(
            programme(
                [
                    activity(
                        "MILE",
                        duration=0.0,
                        task_type="TT_FinMile",
                        cstr_type="CS_MEOA",
                        cstr_date=datetime(2027, 1, 5, 16, 0),
                    )
                ]
            )
        )
        assert result["MILE"].early_finish == datetime(2027, 1, 5, 16, 0)


def test_a_finish_floor_outside_working_time_rolls_forward():
    """A finish-to-finish link across calendars is the one way the forward
    pass is handed a finish that is not working time at all: a predecessor
    whose day ends at 17:00 driving an activity whose day ends at 16:00.
    Four of Programme C's do it, and P6 moves every one to the next working
    morning rather than back to the previous evening.
    """
    result = schedule(
        programme(
            [
                activity("DRIVER", duration=8.0, clndr_id="2"),
                activity("DRIVEN", duration=0.0, clndr_id="1"),
            ],
            [link("DRIVER", "DRIVEN", "PR_FF")],
            calendars=two_calendars(),
        )
    )
    assert result["DRIVER"].early_finish == datetime(2027, 1, 4, 17, 0)
    assert result["DRIVEN"].early_finish == datetime(2027, 1, 5, 8, 0)


def test_a_duration_is_held_to_the_minute_before_it_is_spent():
    """80.016667 hours is eighty hours and one minute plus a millisecond that
    does not exist.

    Spending the millisecond matters at exactly one point: when the rest of
    the duration has just used up the last shift. A whole millisecond is
    still owing, so the activity rolls into the next morning and finishes a
    shift late. Two of Programme C's did, and P6 ends both at the shift end.
    """
    cal = build_work_calendars({"1": calendar("1")})["1"]
    one_minute_before_the_end = datetime(2027, 1, 4, 15, 59)
    assert cal.add_work_hours(one_minute_before_the_end, 8.016667) == datetime(
        2027, 1, 5, 16, 0
    )


def test_a_start_cap_outside_working_time_retreats():
    """The backward pass mirrors the forward one here, and must not.

    A start-to-finish successor on a calendar whose day ends at 17:00 caps an
    activity whose day ends at 16:00. P6 puts that activity's late start at
    16:00 the same day - the latest moment it could still begin - and not at
    08:00 the next, which is where rolling forward puts it. Programme C has
    one, and it was the last of its late starts to come right.
    """
    result = schedule(
        programme(
            [
                activity("EARLY", duration=8.0, clndr_id="1"),
                activity("GATE", duration=40.0, clndr_id="2"),
                activity("LATER", duration=8.0, clndr_id="2"),
                activity("TAIL", duration=8.0, clndr_id="2"),
                # Holds the end of the programme a month out, so nothing
                # here is capped by the ceiling instead of by its successor.
                activity("RUNNER", duration=400.0, clndr_id="2"),
            ],
            [
                link("EARLY", "LATER", "PR_SF"),
                link("GATE", "LATER"),
                link("LATER", "TAIL"),
            ],
            calendars=two_calendars(),
        )
    )
    # LATER's late finish is a 17:00, an hour past anything EARLY's own
    # calendar can do. EARLY may still begin at 16:00 that same day.
    assert result["LATER"].late_finish == datetime(2027, 3, 11, 17, 0)
    assert result["EARLY"].late_start == datetime(2027, 3, 11, 16, 0)
    assert result["EARLY"].late_finish == datetime(2027, 3, 12, 16, 0)
