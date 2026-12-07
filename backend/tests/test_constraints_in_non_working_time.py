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

    def test_a_mandatory_date_rolls_forward_like_any_other(self):
        """It was left where it was written until something measured it.

        The reasoning for leaving it was that a mandatory date overrides the
        logic rather than bending around it, and that nothing had measured
        the case. Programme C has: a mandatory start written on a Friday that
        its calendar does not work, which P6 puts on the Monday - the same
        roll a soft start constraint gets. Overriding the logic turns out not
        to mean overriding the calendar.
        """
        result = schedule(
            programme([activity("A", cstr_type="CS_MANDSTART", cstr_date=SATURDAY)])
        )
        assert result["A"].early_start == MONDAY_AFTER

    def test_a_constraint_that_fixes_the_start_fixes_it_in_both_passes(self):
        """A mandatory start leaves the backward pass no freedom either, so
        the activity has no float. P6 gives all four of Programme C's a late
        start equal to the early one."""
        result = schedule(
            programme([activity("A", duration=8.0, cstr_type="CS_MANDSTART", cstr_date=SATURDAY)])
        )
        assert result["A"].late_start == result["A"].early_start
        assert result["A"].total_float == 0.0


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


class TestAMilestoneAtAShiftStart:
    """A finish milestone driven to a shift start stays there.

    `_as_finish` pulled anything that was not a start milestone back to the
    previous working finish. For an activity with work to do that is right -
    it cannot finish at 08:00 having done nothing. A milestone has no work in
    it, so there is nothing to pull back, and P6 leaves it where the logic put
    it.

    Measured on Programme C: 51 of its finish milestones are driven by an FF
    link from a milestone P6 placed at a shift start, and every one of them
    was a shift early here. Nothing in Programme A or B has that shape, which
    is why two files agreeing to the hour did not catch it.
    """

    # A start milestone pinned to a Wednesday morning, so the FF floor it
    # hands its successor is later than anything that successor's own logic
    # would reach - which is what makes the backward normalisation run at all.
    WEDNESDAY = datetime(2027, 1, 6, 8, 0)
    TUESDAY_MORNING = datetime(2027, 1, 5, 8, 0)

    def _driver(self):
        return activity(
            "DRIVER",
            duration=0.0,
            task_type="TT_Mile",
            cstr_type="CS_MSOA",
            cstr_date=self.WEDNESDAY,
        )

    def test_the_driving_milestone_sits_at_the_shift_start(self):
        result = schedule(programme([self._driver()]))
        assert result["DRIVER"].early_finish == self.WEDNESDAY

    def test_a_finish_milestone_does_not_retreat_to_the_previous_evening(self):
        result = schedule(
            programme(
                [self._driver(), activity("MILE", duration=0.0, task_type="TT_FinMile")],
                [link("DRIVER", "MILE", "PR_FF")],
            )
        )
        assert result["MILE"].early_finish == self.WEDNESDAY
        assert result["MILE"].early_start == self.WEDNESDAY

    def test_an_activity_with_work_in_it_does_not_retreat_either(self):
        """The rule is about the moment, not about having no work to do.

        This asserted the opposite, on the reasoning that eight hours cannot
        end at 08:00 on the day they are driven to. Programme C says they
        can: it has an eight-hour task and a two-thousand-hour one driven to
        a shift start, and P6 ends both there rather than on the previous
        evening. The retreat is for turning a successor's start into the
        finish that drives it, and nothing is being turned round here - the
        link already says finish when the predecessor does.
        """
        result = schedule(
            programme(
                [self._driver(), activity("TASK", duration=8.0)],
                [link("DRIVER", "TASK", "PR_FF")],
            )
        )
        assert result["TASK"].early_finish == self.WEDNESDAY
        assert result["TASK"].early_start == self.TUESDAY_MORNING
