"""The backward pass: four things Programme C's late dates settled.

936 of its late finishes were wrong, and only 13 of those were wrong on their
own account - the rest were downstream of one of the 13. The causes were
small and separable, which is the only reason a figure that size came back in
one go.
"""

from datetime import datetime

from app.engine.scheduler import schedule
from tests.builders import MONDAY, activity, link, programme


class TestNothingFinishesAfterTheProgrammeDoes:
    """The project end is not only the fallback for an open end.

    It was applied when an activity had no successor at all, and logic can
    ask for a later finish while still having one. Programme C asks in two
    different ways, and P6 clips both.
    """

    def test_a_start_to_start_successor_leaves_the_finish_unbounded(self):
        """The successor caps the start and says nothing about the finish, so
        the duration runs on from there - in this case to the end of March,
        a fortnight past the last thing in the programme.
        """
        result = schedule(
            programme(
                [
                    activity("LONG", duration=80.0),
                    activity("TAIL", duration=8.0),
                    activity("RUNNER", duration=400.0),
                ],
                [link("LONG", "TAIL", "PR_SS")],
            )
        )
        # TAIL has nothing downstream, so its late start sits at the end of
        # the programme and LONG's start is capped there. Ten days of work
        # from that point would finish on 26 March.
        assert result.by_code("TAIL").late_start == datetime(2027, 3, 12, 8, 0)
        assert result.project_finish == datetime(2027, 3, 12, 16, 0)
        assert result.by_code("LONG").late_finish == datetime(2027, 3, 12, 16, 0)

    def test_a_finish_to_finish_link_with_a_negative_lag_reaches_past_the_end(self):
        """The cap is the successor's late finish plus eight hours, which is
        a day beyond the last thing in the programme."""
        result = schedule(
            programme(
                [
                    activity("EARLIER", duration=8.0),
                    activity("LAST", duration=8.0),
                ],
                [link("EARLIER", "LAST", "PR_FF", lag=-8.0)],
            )
        )
        assert result.project_finish == datetime(2027, 1, 4, 16, 0)
        assert result.by_code("EARLIER").late_finish == datetime(2027, 1, 4, 16, 0)


def test_a_start_capped_late_finish_still_lands_where_work_can_end():
    """A successor that only holds the start back leaves the finish to the
    duration, and the result was written down without the retreat every other
    late finish gets. Programme C has a zero-duration task whose start is
    capped at a Friday morning and whose late dates P6 puts on the Thursday
    evening.
    """
    result = schedule(
        programme(
            [
                activity("FLAG", duration=0.0),
                activity("GATE", duration=40.0),
                activity("TOGETHER", duration=8.0),
            ],
            [
                link("FLAG", "TOGETHER", "PR_SS"),
                link("GATE", "TOGETHER"),
            ],
        )
    )
    flag = result.by_code("FLAG")
    # TOGETHER's late start is the Monday morning; a zero-duration task that
    # has to be done by then is done the Friday evening.
    assert result.by_code("TOGETHER").late_start == datetime(2027, 1, 11, 8, 0)
    assert flag.late_finish == datetime(2027, 1, 8, 16, 0)
    assert flag.late_start == flag.late_finish


class TestAConstraintThatFixesTheStartFixesItBothWays:
    """`CS_MSO` and `CS_MANDSTART` say the activity starts *on* a date.

    The forward pass honoured that and the backward pass did not, so the
    activity carried float it did not have and so did everything behind it.
    P6 gives all five of Programme C's a late start equal to its early start.
    """

    def test_start_on_pins_the_late_start(self):
        result = schedule(
            programme(
                [
                    activity(
                        "PINNED",
                        duration=16.0,
                        cstr_type="CS_MSO",
                        cstr_date=MONDAY,
                    ),
                    activity("AFTER", duration=8.0),
                    # Sets the end of the programme a month out, so AFTER has
                    # a month of float to hand back. Without the pin that
                    # float reaches PINNED and its late start goes to
                    # February.
                    activity("RUNNER", duration=200.0),
                ],
                [link("PINNED", "AFTER")],
            )
        )
        pinned = result.by_code("PINNED")
        assert result.by_code("AFTER").late_start == datetime(2027, 2, 5, 8, 0)
        assert pinned.late_start == MONDAY
        assert pinned.late_finish == datetime(2027, 1, 5, 16, 0)
        assert pinned.total_float == 0.0

    def test_a_mandatory_start_pins_the_start_and_not_the_finish(self):
        """It used to pin the *finish* to a start date and then subtract the
        duration, putting the whole activity one duration early. Three of
        Programme C's four mandatory starts show it; the fourth has no
        duration, so the error cancelled and the case looked covered."""
        result = schedule(
            programme(
                [
                    activity(
                        "PINNED",
                        duration=16.0,
                        cstr_type="CS_MANDSTART",
                        cstr_date=MONDAY,
                    ),
                    activity("AFTER", duration=8.0),
                    activity("RUNNER", duration=200.0),
                ],
                [link("PINNED", "AFTER")],
            )
        )
        pinned = result.by_code("PINNED")
        assert pinned.late_start == MONDAY
        assert pinned.late_finish == datetime(2027, 1, 5, 16, 0)
        assert pinned.total_float == 0.0


def test_float_is_reported_at_the_precision_p6_writes_it():
    """543 of Programme C's activities agreed with P6 on all four dates and
    disagreed on total float, every one of them by less than a millionth of
    an hour: 776.0166666666667 against P6's 776.016667.

    A duration of one minute past the hour is enough to produce thirds of an
    hour forever, and P6 writes six decimal places and stops. Comparing the
    unrounded figure against the one in the file is comparing two different
    answers to the same question.
    """
    result = schedule(
        programme(
            [
                activity("SLACK", duration=8 + 1 / 60),
                activity("DRIVER", duration=40.0),
                activity("END", duration=8.0),
            ],
            [link("SLACK", "END"), link("DRIVER", "END")],
        )
    )
    slack = result.by_code("SLACK")
    assert slack.total_float == 31.983333
    assert slack.free_float == 31.983333
