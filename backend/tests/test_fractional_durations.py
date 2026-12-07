"""Dates land on the minute P6 writes, not a fraction of a second off it.

P6 holds a duration to six decimal places and writes every date to the whole
minute. Adding 159.983333 hours as a timedelta lands a fraction of a second
away from the minute P6 recorded, and that is enough for every date downstream
to disagree - by an amount no planner could ever see and every comparison can.

Programme C is the first file here with fractional durations. 199 of its
mismatching early starts differed by less than a second, which is why the two
whole-hour programmes before it agreed on every date.
"""

from datetime import datetime

from app.engine.calendars import build_work_calendars
from app.engine.scheduler import schedule

from tests.builders import activity, calendar, link, programme

MONDAY_0800 = datetime(2027, 1, 4, 8, 0)


def cal():
    return build_work_calendars({"1": calendar("1")})["1"]


class TestTheArithmeticLandsOnAMinute:
    def test_a_fractional_duration_gives_a_whole_minute(self):
        finish = cal().add_work_hours(MONDAY_0800, 1.983333)
        assert finish.second == 0 and finish.microsecond == 0
        assert finish == datetime(2027, 1, 4, 9, 59)

    def test_going_backwards_lands_on_a_minute_too(self):
        start = cal().add_work_hours(datetime(2027, 1, 4, 16, 0), -1.983333)
        assert start.second == 0 and start.microsecond == 0
        assert start == datetime(2027, 1, 4, 14, 1)

    def test_a_whole_hour_is_untouched(self):
        assert cal().add_work_hours(MONDAY_0800, 8.0) == datetime(2027, 1, 4, 16, 0)

    def test_it_never_rounds_past_the_end_of_the_shift(self):
        """A duration a hair under the shift ends at the shift, not after it."""
        assert cal().add_work_hours(MONDAY_0800, 7.9999999) == datetime(2027, 1, 4, 16, 0)

    def test_it_never_rounds_before_the_start_of_the_shift(self):
        assert cal().add_work_hours(
            datetime(2027, 1, 4, 16, 0), -7.9999999
        ) == MONDAY_0800


class TestTheDriftDoesNotCompound:
    def test_a_chain_of_fractional_activities_stays_on_the_minute(self):
        """Each date is a whole minute before it becomes the next one's input.

        Rounding only at the end would let the error accumulate down the
        chain; rounding as each date is produced is what stops it.
        """
        chain = [activity(f"A{i}", duration=159.983333) for i in range(6)]
        links = [link(f"A{i}", f"A{i+1}") for i in range(5)]
        result = schedule(programme(chain, links))
        for i in range(6):
            a = result[f"A{i}"]
            assert a.early_start.second == 0 and a.early_start.microsecond == 0
            assert a.early_finish.second == 0 and a.early_finish.microsecond == 0
