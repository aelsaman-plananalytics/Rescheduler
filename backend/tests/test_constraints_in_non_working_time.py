"""Two behaviours a second real programme settled, pinned without it.

Programme B is a client file and is not in the repository, so the rules it
measured are stated here against the synthetic five-day calendar. Both were
wrong in a way that no aggregate would have shown: the dates, the float and
the critical path all stayed correct while a start date was a day out, and the
free float was wrong only on an open end that a constraint had taken the total
float away from.
"""

from datetime import datetime

from app.engine.scheduler import schedule

from tests.builders import activity, link, programme

FRIDAY = datetime(2027, 1, 8, 8, 0)
SATURDAY = datetime(2027, 1, 9, 8, 0)
MONDAY_AFTER = datetime(2027, 1, 11, 8, 0)


class TestAStartConstraintInNonWorkingTime:
    """P6 moves it to the next working start; it does not hold work on a Sunday.

    Measured on Programme B, whose two mismatching activities were
    constrained to Easter Monday and the Spring Bank Holiday - non-working on
    their calendar - while its other ten `CS_MSOA` activities, all on working
    days, matched exactly.
    """

    def test_rolls_forward_to_the_next_working_start(self):
        result = schedule(
            programme([activity("A", cstr_type="CS_MSOA", cstr_date=SATURDAY)])
        )
        assert result["A"].early_start == MONDAY_AFTER

    def test_a_date_already_in_working_time_is_left_alone(self):
        """The control: ten of Programme B's twelve looked like this."""
        result = schedule(
            programme([activity("A", cstr_type="CS_MSOA", cstr_date=FRIDAY)])
        )
        assert result["A"].early_start == FRIDAY

    def test_the_finish_is_the_same_either_way(self):
        """Why this hid for so long.

        Duration is counted in working time, so the weekend contributes
        nothing: the activity finishes at the same moment whether it is
        recorded as starting on the Saturday or on the Monday. Every total,
        every float and the critical path agreed while the start was wrong.
        """
        weekend = schedule(
            programme([activity("A", duration=16.0, cstr_type="CS_MSOA", cstr_date=SATURDAY)])
        )
        working = schedule(
            programme([activity("A", duration=16.0, cstr_type="CS_MSOA", cstr_date=MONDAY_AFTER)])
        )
        assert weekend["A"].early_finish == working["A"].early_finish

    def test_a_mandatory_date_is_left_exactly_where_it_was_written(self):
        """It overrides the logic rather than bending around it, and it is
        already declared unsupported - moving it would be inventing a
        behaviour nothing has measured."""
        result = schedule(
            programme([activity("A", cstr_type="CS_MANDSTART", cstr_date=SATURDAY)])
        )
        assert result["A"].early_start == SATURDAY


class TestFreeFloatOnAnOpenEnd:
    """With nothing downstream, the slack runs to the end of the programme.

    Measured on Programme B's two open ends: the one sitting on the project
    finish has none, and the one five years earlier has every working hour
    between the two - 9,872 of them, which is what its calendar counts.
    """

    def _programme(self):
        # A long spine that sets the project finish, and a short open end held
        # at its own finish by a constraint - so it has no total float at all.
        pinned = datetime(2027, 1, 5, 16, 0)
        return programme(
            [
                activity("SPINE_A", duration=40.0),
                activity("SPINE_B", duration=40.0),
                activity("OPEN", duration=8.0, cstr_type="CS_MEO", cstr_date=pinned),
            ],
            [link("SPINE_A", "SPINE_B")],
        )

    def test_the_open_end_has_no_total_float(self):
        """The constraint pins both of its finishes - which is exactly why
        returning total float here was wrong, not merely different."""
        result = schedule(self._programme())
        assert result["OPEN"].total_float == 0.0

    def test_free_float_runs_to_the_project_finish(self):
        result = schedule(self._programme())
        finish = max(
            a.early_finish for a in result.activities.values() if a.early_finish
        )
        assert result["OPEN"].early_finish is not None
        assert result["OPEN"].early_finish < finish
        # The open end finishes on the Tuesday; the spine runs to the Friday
        # of the week after. Eight working days between them, at eight hours.
        assert result["OPEN"].free_float == 64.0

    def test_an_open_end_on_the_project_finish_has_none(self):
        result = schedule(
            programme(
                [activity("A", duration=40.0), activity("B", duration=40.0)],
                [link("A", "B")],
            )
        )
        assert result["B"].free_float == 0.0

    def test_an_activity_with_a_successor_is_untouched(self):
        """The rule applies to open ends only - everything else still measures
        the gap to its earliest successor."""
        result = schedule(
            programme(
                [activity("A", duration=8.0), activity("B", duration=8.0), activity("C", duration=40.0)],
                [link("A", "C"), link("B", "C")],
            )
        )
        assert result["A"].free_float == 0.0
        assert result["B"].free_float == 0.0
