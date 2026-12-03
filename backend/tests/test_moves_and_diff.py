"""Moving an activity and reading the impact, on networks small enough to check by hand.

The calendar is Monday to Friday, 08:00 to 16:00, with the data date at
midnight on Monday 4 January 2027.
"""

from datetime import datetime

import pytest

from app.engine.diff import diff_schedules
from app.engine.moves import DateMove, apply_move, apply_moves
from app.engine.scheduler import schedule
from tests.builders import activity, link, programme

MON = datetime(2027, 1, 4, 8, 0)
TUE = datetime(2027, 1, 5, 8, 0)
WED = datetime(2027, 1, 6, 8, 0)
WED_PM = datetime(2027, 1, 6, 16, 0)
THU = datetime(2027, 1, 7, 8, 0)
THU_PM = datetime(2027, 1, 7, 16, 0)
FRI_PM = datetime(2027, 1, 8, 16, 0)


def chain():
    """A -> B -> C, one day each, no slack anywhere."""
    return programme(
        [activity("A"), activity("B"), activity("C")],
        [link("A", "B"), link("B", "C")],
    )


def fork():
    """A (1 day) and B (3 days) both feed C. A has 16 hours of float."""
    return programme(
        [activity("A"), activity("B", duration=24.0), activity("C")],
        [link("A", "C"), link("B", "C")],
    )


# -- the move itself ---------------------------------------------------


def test_a_move_does_not_touch_the_programme_it_was_given():
    """The baseline has to survive, or every diff compares a thing to itself."""
    original = chain()
    before = schedule(original)
    apply_move(original, DateMove("A", WED))
    assert original.activities["A"].cstr_type is None
    assert schedule(original).activities == before.activities


def test_a_drag_is_written_as_a_soft_start_constraint():
    moved = apply_move(chain(), DateMove("A", WED)).programme
    assert moved.activities["A"].cstr_type == "CS_MSOA"
    assert moved.activities["A"].cstr_date == WED


def test_dragging_the_finish_writes_a_finish_constraint():
    moved = apply_move(chain(), DateMove("A", WED_PM, anchor="finish")).programme
    assert moved.activities["A"].cstr_type == "CS_MEOA"


def test_a_hard_constraint_can_be_asked_for():
    move = DateMove("A", WED, constraint="CS_MANDSTART")
    moved = apply_move(chain(), move).programme
    assert moved.activities["A"].cstr_type == "CS_MANDSTART"


def test_replacing_an_existing_constraint_is_reported_not_silent():
    prog = programme([activity("A", cstr_type="CS_MSOA", cstr_date=TUE)])
    result = apply_move(prog, DateMove("A", THU))
    assert result.replaced_anything
    assert [(r.task_code, r.constraint, r.date) for r in result.replaced] == [
        ("A", "CS_MSOA", TUE)
    ]


def test_a_date_dropped_on_a_weekend_lands_on_the_next_working_morning():
    """A user picks a day; a constraint needs an instant work can happen in."""
    saturday = datetime(2027, 1, 9, 0, 0)
    moved = apply_move(chain(), DateMove("A", saturday)).programme
    assert moved.activities["A"].cstr_date == datetime(2027, 1, 11, 8, 0)


def test_a_date_dropped_on_a_working_day_lands_at_the_start_of_it():
    midnight = datetime(2027, 1, 6, 0, 0)
    moved = apply_move(chain(), DateMove("A", midnight)).programme
    assert moved.activities["A"].cstr_date == WED


def test_a_finish_drag_lands_on_the_last_working_instant_instead():
    saturday = datetime(2027, 1, 9, 0, 0)
    move = DateMove("A", saturday, anchor="finish")
    moved = apply_move(chain(), move).programme
    assert moved.activities["A"].cstr_date == datetime(2027, 1, 8, 16, 0)


def test_an_exact_datetime_can_be_demanded():
    """Constraints read from elsewhere carry their own time and must survive.

    The pass honours a constraint date exactly, which is what puts the eleven
    CS_MEOA milestones in Programme A where P6 puts them. Snapping is about what a
    drag means, so a caller that is not dragging turns it off.
    """
    noon_on_a_sunday = datetime(2027, 1, 10, 12, 0)
    move = DateMove("A", noon_on_a_sunday, snap_to_working_time=False)
    moved = apply_move(chain(), move).programme
    assert moved.activities["A"].cstr_date == noon_on_a_sunday


def test_moving_an_activity_that_is_not_there_is_an_error():
    with pytest.raises(KeyError):
        apply_move(chain(), DateMove("NOPE", WED))


def test_an_unrecognised_anchor_is_an_error():
    with pytest.raises(ValueError):
        apply_move(chain(), DateMove("A", WED, anchor="middle"))


# -- what the move does to the programme -------------------------------


def test_delaying_a_critical_activity_slips_the_completion_date():
    prog = chain()
    before = schedule(prog)
    after = schedule(apply_move(prog, DateMove("A", WED)).programme)
    d = diff_schedules(before, after, prog)

    assert d.completion_before == WED_PM
    assert d.completion_after == FRI_PM
    assert d.completion_slip_hours == 16.0
    assert d.completion_slip_days == 2.0
    assert d.completion_moved


def test_delaying_within_float_does_not_move_the_completion_date():
    """The check a planner would run first: slack absorbs the delay."""
    prog = fork()
    before = schedule(prog)
    after = schedule(apply_move(prog, DateMove("A", WED)).programme)
    d = diff_schedules(before, after, prog)

    assert before.by_code("A").total_float == 16.0
    assert not d.completion_moved
    assert d.completion_slip_hours == 0.0


def test_float_erosion_is_reported_even_when_nothing_moves():
    """A is pushed two days into its two days of float: no slip, no slack left."""
    prog = fork()
    before = schedule(prog)
    after = schedule(apply_move(prog, DateMove("A", WED)).programme)
    d = diff_schedules(before, after, prog)

    eroded = d.float_eroded
    assert [c.task_code for c in eroded] == ["A"]
    assert eroded[0].float_lost == 16.0
    assert eroded[0].total_float_after == 0.0
    assert eroded[0].became_critical


def test_a_move_can_hand_float_back():
    """Dragging forwards is a real action too, and erosion must not go unsigned."""
    prog = programme(
        [activity("A", cstr_type="CS_MSOA", cstr_date=WED), activity("B", duration=24.0)],
    )
    before = schedule(prog)
    after = schedule(apply_move(prog, DateMove("A", MON)).programme)
    d = diff_schedules(before, after, prog)

    change = next(c for c in d.changes if c.task_code == "A")
    assert change.float_lost == -16.0
    assert d.float_eroded == ()


def test_a_mandatory_date_drives_the_whole_feeding_chain_negative():
    """A hard constraint overrides logic, and the negative float propagates back.

    C is pulled to Monday although A and B have not finished. P6 allows that -
    a mandatory date beats logic - and records the impossibility as negative
    float on everything that feeds it, deepest furthest back.

    The completion date *improves*, which is the tell. B is now the last thing
    to finish, so the programme looks a day shorter while being unbuildable.
    Reporting the slip without the negative float would be actively
    misleading, which is why the diff carries both.
    """
    prog = chain()
    before = schedule(prog)
    move = DateMove("C", MON, constraint="CS_MANDSTART")
    after = schedule(apply_move(prog, move).programme)
    d = diff_schedules(before, after, prog)

    assert after.by_code("C").early_start == MON
    assert [c.task_code for c in d.newly_negative] == ["A", "B", "C"]
    assert after.by_code("A").total_float == -24.0
    assert after.by_code("C").total_float == -8.0
    assert d.completion_slip_hours == -8.0


def test_the_diff_lists_only_what_changed():
    prog = fork()
    before = schedule(prog)
    after = schedule(apply_move(prog, DateMove("A", WED)).programme)
    d = diff_schedules(before, after, prog)

    assert [c.task_code for c in d.changes] == ["A"]
    assert d.unchanged == 2
    assert [c.task_code for c in d.moved] == ["A"]


def test_a_move_that_changes_nothing_produces_an_empty_diff():
    """Dragging an activity to where it already sits is a no-op."""
    prog = chain()
    before = schedule(prog)
    after = schedule(apply_move(prog, DateMove("A", MON)).programme)
    d = diff_schedules(before, after, prog)

    assert d.changes == ()
    assert d.unchanged == 3
    assert not d.completion_moved


# -- several changes at once -------------------------------------------


def test_moves_apply_together_in_one_pass():
    """Not one reschedule each: a change event is a set, not a sequence."""
    prog = chain()
    before = schedule(prog)
    moved = apply_moves(prog, [DateMove("A", WED), DateMove("C", THU)]).programme
    after = schedule(moved)

    assert moved.activities["A"].cstr_type == "CS_MSOA"
    assert moved.activities["C"].cstr_type == "CS_MSOA"
    d = diff_schedules(before, after, prog)
    assert {c.task_code for c in d.moved} == {"A", "B", "C"}


def test_each_displaced_constraint_is_named():
    prog = programme(
        [
            activity("A", cstr_type="CS_MSOA", cstr_date=TUE),
            activity("B", cstr_type="CS_MEOA", cstr_date=WED_PM),
        ]
    )
    result = apply_moves(prog, [DateMove("A", THU), DateMove("B", THU)])
    assert [r.task_code for r in result.replaced] == ["A", "B"]
    assert [r.constraint for r in result.replaced] == ["CS_MSOA", "CS_MEOA"]


def test_moving_one_activity_twice_is_refused():
    with pytest.raises(ValueError, match="moved twice"):
        apply_moves(chain(), [DateMove("A", WED), DateMove("A", THU)])


def test_an_empty_change_set_leaves_the_programme_alone():
    prog = chain()
    result = apply_moves(prog, [])
    assert result.programme is prog
    assert result.moves == ()


def test_an_unknown_activity_is_caught_before_anything_is_applied():
    """Nothing is half-applied: the whole set is checked first."""
    prog = chain()
    with pytest.raises(KeyError):
        apply_moves(prog, [DateMove("A", WED), DateMove("NOPE", THU)])
    assert prog.activities["A"].cstr_type is None
