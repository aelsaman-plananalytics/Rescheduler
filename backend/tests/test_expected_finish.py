"""Expected finish: the planner states the date and P6 resizes the work.

`sched_use_expect_end_flag` turns this on. The activity's remaining duration
stops being an input and becomes an answer - P6 measures from wherever the
logic puts the start to the stated finish, and writes the result back into
`remain_drtn_hr_cnt` on export.

Which is why this behaviour could sit declared unsupported while being right
on all 74 of Programme C's: the number in the file already equalled the span
between the dates in the file, so reading the field reproduced P6 exactly. It
reproduces P6 only for the schedule the file was exported with. Move the
start - which is the entire purpose of this tool - and the field is stale.
"""

from datetime import datetime

from app.engine.scheduler import schedule
from tests.builders import MONDAY, activity, link, programme

WEDNESDAY_PM = datetime(2027, 1, 6, 16, 0)
FRIDAY_PM = datetime(2027, 1, 8, 16, 0)


def test_the_finish_holds_and_the_work_shrinks_when_the_start_moves():
    """The whole of it, in one case. HELD is written as five days of work
    finishing on the Friday; a predecessor pushes its start to Wednesday, and
    P6 keeps the Friday and leaves three days of work."""
    result = schedule(
        programme(
            [
                activity("DELAY", duration=16.0),
                activity("HELD", duration=40.0, expect_end=FRIDAY_PM),
            ],
            [link("DELAY", "HELD")],
            use_expect_end=True,
        )
    )
    held = result.by_code("HELD")
    assert held.early_start == datetime(2027, 1, 6, 8, 0)
    assert held.early_finish == FRIDAY_PM


def test_without_the_expected_finish_the_same_programme_runs_on():
    """The control. The only difference is the stated finish, and without it
    the forty hours of work decide where the activity ends."""
    result = schedule(
        programme(
            [
                activity("DELAY", duration=16.0),
                activity("HELD", duration=40.0),
            ],
            [link("DELAY", "HELD")],
            use_expect_end=True,
        )
    )
    assert result.by_code("HELD").early_finish == datetime(2027, 1, 12, 16, 0)


def test_the_flag_has_to_be_on():
    """P6 keeps the dates on the activity and the switch in the options, and
    an activity carrying an expected finish in a programme that does not use
    them is ordinary work."""
    result = schedule(
        programme(
            [
                activity("DELAY", duration=16.0),
                activity("HELD", duration=40.0, expect_end=FRIDAY_PM),
            ],
            [link("DELAY", "HELD")],
            use_expect_end=False,
        )
    )
    assert result.by_code("HELD").early_finish == datetime(2027, 1, 12, 16, 0)


def test_a_stale_duration_in_the_file_does_not_decide_the_finish():
    """The field and the expected finish disagree here by four days. P6's
    export never contains that disagreement, because P6 rewrites the field -
    which is exactly why reading the field looks correct until something
    moves."""
    result = schedule(
        programme(
            [activity("HELD", duration=8.0, expect_end=FRIDAY_PM)],
            use_expect_end=True,
        )
    )
    held = result.by_code("HELD")
    assert held.early_start == MONDAY
    assert held.early_finish == FRIDAY_PM


def test_a_start_past_the_expected_finish_leaves_nothing_to_do():
    """Two of Programme C's 74 are in this state: P6 writes a remaining
    duration of zero and puts the finish on the start, days after the date
    the planner asked for."""
    result = schedule(
        programme(
            [
                activity("DELAY", duration=56.0),
                activity("HELD", duration=40.0, expect_end=WEDNESDAY_PM),
            ],
            [link("DELAY", "HELD")],
            use_expect_end=True,
        )
    )
    held = result.by_code("HELD")
    assert held.early_start == datetime(2027, 1, 13, 8, 0)
    assert held.early_finish == held.early_start


def test_the_backward_pass_measures_the_same_work_as_the_forward_one():
    """The late dates come from the same duration, or an activity would be
    one length going forwards and another coming back, and its float would be
    the difference between two different activities."""
    result = schedule(
        programme(
            [
                activity("DELAY", duration=16.0),
                activity("HELD", duration=40.0, expect_end=FRIDAY_PM),
                activity("AFTER", duration=8.0),
            ],
            [link("DELAY", "HELD"), link("HELD", "AFTER")],
            use_expect_end=True,
        )
    )
    held = result.by_code("HELD")
    # Three days of work, so three days between the late dates - not the five
    # the stale field would give.
    assert held.late_start == datetime(2027, 1, 6, 8, 0)
    assert held.late_finish == FRIDAY_PM
    assert held.total_float == 0.0


def test_an_expected_finish_in_non_working_time_comes_back_to_the_work():
    """A date written at a shift start means the work before it, the same
    reading every other finish in the pass gets."""
    result = schedule(
        programme(
            [activity("HELD", duration=40.0, expect_end=datetime(2027, 1, 7, 8, 0))],
            use_expect_end=True,
        )
    )
    assert result.by_code("HELD").early_finish == WEDNESDAY_PM
