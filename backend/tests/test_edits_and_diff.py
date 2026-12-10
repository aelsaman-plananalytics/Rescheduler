"""Moving an activity and reading the impact, on networks small enough to check by hand.

The calendar is Monday to Friday, 08:00 to 16:00, with the data date at
midnight on Monday 4 January 2027.
"""

from datetime import datetime

import pytest

from app.engine.diff import diff_schedules
from app.engine.edits import Edit, LinkEdit, apply_edit, apply_edits
from app.engine.network import CircularLogicError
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
    apply_edit(original, Edit("A", WED, constraint="CS_MSOA"))
    assert original.activities["A"].cstr_type is None
    assert schedule(original).activities == before.activities


def test_a_drag_is_written_as_a_soft_start_constraint():
    moved = apply_edit(chain(), Edit("A", WED, constraint="CS_MSOA")).programme
    assert moved.activities["A"].cstr_type == "CS_MSOA"
    assert moved.activities["A"].cstr_date == WED


def test_dragging_the_finish_writes_a_finish_constraint():
    moved = apply_edit(chain(), Edit("A", WED_PM, anchor="finish", constraint="CS_MEOA")).programme
    assert moved.activities["A"].cstr_type == "CS_MEOA"


def test_a_hard_constraint_can_be_asked_for():
    move = Edit("A", WED, constraint="CS_MANDSTART")
    moved = apply_edit(chain(), move).programme
    assert moved.activities["A"].cstr_type == "CS_MANDSTART"


def test_replacing_an_existing_constraint_is_reported_not_silent():
    prog = programme([activity("A", cstr_type="CS_MSOA", cstr_date=TUE)])
    result = apply_edit(prog, Edit("A", THU, constraint="CS_MSOA"))
    assert result.replaced_anything
    assert [(r.task_code, r.constraint, r.date) for r in result.replaced] == [
        ("A", "CS_MSOA", TUE)
    ]


def test_a_date_dropped_on_a_weekend_lands_on_the_next_working_morning():
    """A user picks a day; a constraint needs an instant work can happen in."""
    saturday = datetime(2027, 1, 9, 0, 0)
    moved = apply_edit(chain(), Edit("A", saturday, constraint="CS_MSOA")).programme
    assert moved.activities["A"].cstr_date == datetime(2027, 1, 11, 8, 0)


def test_a_date_dropped_on_a_working_day_lands_at_the_start_of_it():
    midnight = datetime(2027, 1, 6, 0, 0)
    moved = apply_edit(chain(), Edit("A", midnight, constraint="CS_MSOA")).programme
    assert moved.activities["A"].cstr_date == WED


def test_a_finish_drag_lands_on_the_last_working_instant_instead():
    saturday = datetime(2027, 1, 9, 0, 0)
    move = Edit("A", saturday, anchor="finish", constraint="CS_MEOA")
    moved = apply_edit(chain(), move).programme
    assert moved.activities["A"].cstr_date == datetime(2027, 1, 8, 16, 0)


def test_an_exact_datetime_can_be_demanded():
    """Constraints read from elsewhere carry their own time and must survive.

    The pass honours a constraint date exactly, which is what puts the eleven
    CS_MEOA milestones in Programme A where P6 puts them. Snapping is about what a
    drag means, so a caller that is not dragging turns it off.
    """
    noon_on_a_sunday = datetime(2027, 1, 10, 12, 0)
    move = Edit("A", noon_on_a_sunday, constraint="CS_MSOA", snap_to_working_time=False)
    moved = apply_edit(chain(), move).programme
    assert moved.activities["A"].cstr_date == noon_on_a_sunday


def test_moving_an_activity_that_is_not_there_is_an_error():
    with pytest.raises(KeyError):
        apply_edit(chain(), Edit("NOPE", WED, constraint="CS_MSOA"))


def test_an_unrecognised_anchor_is_an_error():
    with pytest.raises(ValueError):
        apply_edit(chain(), Edit("A", WED, anchor="middle"))


# -- what the move does to the programme -------------------------------


def test_delaying_a_critical_activity_slips_the_completion_date():
    prog = chain()
    before = schedule(prog)
    after = schedule(apply_edit(prog, Edit("A", WED, constraint="CS_MSOA")).programme)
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
    after = schedule(apply_edit(prog, Edit("A", WED, constraint="CS_MSOA")).programme)
    d = diff_schedules(before, after, prog)

    assert before.by_code("A").total_float == 16.0
    assert not d.completion_moved
    assert d.completion_slip_hours == 0.0


def test_float_erosion_is_reported_even_when_nothing_moves():
    """A is pushed two days into its two days of float: no slip, no slack left."""
    prog = fork()
    before = schedule(prog)
    after = schedule(apply_edit(prog, Edit("A", WED, constraint="CS_MSOA")).programme)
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
    after = schedule(apply_edit(prog, Edit("A", MON, constraint="CS_MSOA")).programme)
    d = diff_schedules(before, after, prog)

    change = next(c for c in d.changes if c.task_code == "A")
    assert change.float_lost == -16.0
    assert d.float_eroded == ()


def test_a_mandatory_date_drives_the_whole_feeding_chain_negative():
    """A hard constraint overrides logic, and the negative float propagates back.

    C is pulled to Monday although A and B have not finished. P6 allows that -
    a mandatory date beats logic - and records the impossibility as negative
    float on everything that feeds it. Two days of it each, because each of
    them is two days later than the constraint now leaves room for.

    The completion date *improves*, which is the tell. B is now the last thing
    to finish, so the programme looks a day shorter while being unbuildable.
    Reporting the slip without the negative float would be actively
    misleading, which is why the diff carries both.
    """
    prog = chain()
    before = schedule(prog)
    move = Edit("C", MON, constraint="CS_MANDSTART")
    after = schedule(apply_edit(prog, move).programme)
    d = diff_schedules(before, after, prog)

    assert after.by_code("C").early_start == MON
    # C itself is not negative. The constraint fixes its start in the backward
    # pass as firmly as in the forward one, so it has no float at all rather
    # than less than none - P6 reports zero on every mandatory start measured.
    # The impossibility lands on what feeds it.
    assert [c.task_code for c in d.newly_negative] == ["A", "B"]
    assert after.by_code("A").total_float == -16.0
    assert after.by_code("B").total_float == -16.0
    assert after.by_code("C").total_float == 0.0
    assert d.completion_slip_hours == -8.0


def test_the_diff_lists_only_what_changed():
    prog = fork()
    before = schedule(prog)
    after = schedule(apply_edit(prog, Edit("A", WED, constraint="CS_MSOA")).programme)
    d = diff_schedules(before, after, prog)

    assert [c.task_code for c in d.changes] == ["A"]
    assert d.unchanged == 2
    assert [c.task_code for c in d.moved] == ["A"]


def test_a_move_that_changes_nothing_produces_an_empty_diff():
    """Dragging an activity to where it already sits is a no-op."""
    prog = chain()
    before = schedule(prog)
    after = schedule(apply_edit(prog, Edit("A", MON, constraint="CS_MSOA")).programme)
    d = diff_schedules(before, after, prog)

    assert d.changes == ()
    assert d.unchanged == 3
    assert not d.completion_moved


# -- several changes at once -------------------------------------------


def test_moves_apply_together_in_one_pass():
    """Not one reschedule each: a change event is a set, not a sequence."""
    prog = chain()
    before = schedule(prog)
    moved = apply_edits(prog, [Edit("A", WED, constraint="CS_MSOA"), Edit("C", THU, constraint="CS_MSOA")]).programme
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
    result = apply_edits(prog, [Edit("A", THU, constraint="CS_MSOA"), Edit("B", THU, constraint="CS_MSOA")])
    assert [r.task_code for r in result.replaced] == ["A", "B"]
    assert [r.constraint for r in result.replaced] == ["CS_MSOA", "CS_MEOA"]


def test_moving_one_activity_twice_is_refused():
    with pytest.raises(ValueError, match="edited twice"):
        apply_edits(chain(), [Edit("A", WED, constraint="CS_MSOA"), Edit("A", THU, constraint="CS_MSOA")])


def test_an_empty_change_set_leaves_the_programme_alone():
    prog = chain()
    result = apply_edits(prog, [])
    assert result.programme is prog
    assert result.edits == ()


def test_an_unknown_activity_is_caught_before_anything_is_applied():
    """Nothing is half-applied: the whole set is checked first."""
    prog = chain()
    with pytest.raises(KeyError):
        apply_edits(prog, [Edit("A", WED, constraint="CS_MSOA"), Edit("NOPE", THU, constraint="CS_MSOA")])
    assert prog.activities["A"].cstr_type is None


# -- changing how long something takes ---------------------------------


def test_shortening_an_activity_pulls_its_successors_in():
    """A half-day activity frees up the afternoon.

    Its successor starts at noon, not the next morning: the shift-end rule
    that sends an FS successor to 08:00 applies at a shift end, and noon is
    ordinary working time. So the whole chain comes in by half a day.
    """
    prog = chain()
    before = schedule(prog)
    after = schedule(apply_edit(prog, Edit("A", duration_hours=4.0)).programme)
    d = diff_schedules(before, after, prog)

    noon = datetime(2027, 1, 4, 12, 0)
    assert after.by_code("A").early_start == MON
    assert after.by_code("A").early_finish == noon
    assert after.by_code("B").early_start == noon
    assert d.completion_slip_hours == -4.0


def test_lengthening_a_critical_activity_slips_the_completion_date():
    prog = chain()
    before = schedule(prog)
    after = schedule(apply_edit(prog, Edit("A", duration_hours=24.0)).programme)
    d = diff_schedules(before, after, prog)

    assert after.by_code("A").early_finish == WED_PM
    assert d.completion_slip_hours == 16.0


def test_an_activity_can_be_moved_and_reshortened_in_one_edit():
    prog = chain()
    moved = apply_edit(prog, Edit("A", to=WED, constraint="CS_MSOA", duration_hours=24.0)).programme
    out = schedule(moved)

    assert moved.activities["A"].cstr_type == "CS_MSOA"
    assert moved.activities["A"].remain_drtn_hr_cnt == 24.0
    assert out["A"].early_start == WED
    assert out["A"].early_finish == datetime(2027, 1, 8, 16, 0)


def test_the_original_duration_follows_on_work_that_has_not_started():
    prog = chain()
    after = apply_edit(prog, Edit("A", duration_hours=24.0)).programme
    assert after.activities["A"].target_drtn_hr_cnt == 24.0


def test_the_original_duration_is_left_alone_once_work_has_started():
    """Once an activity has started its original duration is history."""
    started = activity(
        "A", status="TK_Active", act_start=datetime(2026, 12, 1, 8, 0)
    )
    prog = programme([started, activity("B")], [link("A", "B")])
    after = apply_edit(prog, Edit("A", duration_hours=24.0)).programme

    assert after.activities["A"].remain_drtn_hr_cnt == 24.0
    assert after.activities["A"].target_drtn_hr_cnt == 8.0


def test_a_duration_of_zero_is_allowed():
    """P6 permits it, and a nil-duration task is a real thing to try."""
    prog = chain()
    out = schedule(apply_edit(prog, Edit("A", duration_hours=0.0)).programme)
    assert out["A"].early_start == out["A"].early_finish == MON


def test_an_edit_must_actually_change_something():
    with pytest.raises(ValueError, match="changes nothing"):
        apply_edits(chain(), [Edit("A")])


def test_a_negative_duration_is_refused():
    with pytest.raises(ValueError, match="cannot be negative"):
        apply_edits(chain(), [Edit("A", duration_hours=-8.0)])


# -- changing the logic ------------------------------------------------


def test_cutting_a_link_frees_the_successor():
    prog = chain()
    before = schedule(prog)
    after = schedule(
        apply_edits(prog, links=[LinkEdit("A", "B", action="remove")]).programme
    )
    d = diff_schedules(before, after, prog)

    assert after.by_code("B").early_start == MON
    assert d.completion_slip_hours == -8.0


def test_adding_a_link_holds_the_successor_back():
    """C waited only on B; now it waits on the three-day A as well.

    A already set the completion date, so the cost is not C's own delay but
    the one day by which C now finishes after it.
    """
    prog = programme(
        [activity("A", duration=24.0), activity("B"), activity("C")],
        [link("B", "C")],
    )
    before = schedule(prog)
    after = schedule(apply_edits(prog, links=[LinkEdit("A", "C")]).programme)
    d = diff_schedules(before, after, prog)

    assert before.by_code("C").early_start == TUE
    assert before.project_finish == WED_PM
    assert after.by_code("C").early_start == datetime(2027, 1, 7, 8, 0)
    assert d.completion_slip_hours == 8.0


def test_a_link_carries_its_type_and_lag():
    prog = programme([activity("A", duration=16.0), activity("B")])
    moved = apply_edits(
        prog, links=[LinkEdit("A", "B", pred_type="PR_SS", lag_hr_cnt=8.0)]
    ).programme

    assert len(moved.relationships) == 1
    added = moved.relationships[0]
    assert (added.pred_type, added.lag_hr_cnt) == ("PR_SS", 8.0)
    assert schedule(moved)["B"].early_start == TUE


def test_a_pair_may_carry_two_links_of_different_types():
    """The FS-and-FF ladder: five pairs in Programme A do this."""
    prog = chain()
    moved = apply_edits(prog, links=[LinkEdit("A", "B", pred_type="PR_FF")]).programme
    pair = [
        r
        for r in moved.relationships
        if r.pred_task_id == "A" and r.task_id == "B"
    ]
    assert sorted(r.pred_type for r in pair) == ["PR_FF", "PR_FS"]


def test_the_same_link_twice_is_refused():
    with pytest.raises(ValueError, match="already drives"):
        apply_edits(chain(), links=[LinkEdit("A", "B")])


def test_cutting_a_link_that_is_not_there_is_refused():
    with pytest.raises(ValueError, match="no FS link"):
        apply_edits(chain(), links=[LinkEdit("A", "C", action="remove")])


def test_an_activity_cannot_depend_on_itself():
    with pytest.raises(ValueError, match="cannot depend"):
        apply_edits(chain(), links=[LinkEdit("A", "A")])


def test_an_unknown_relationship_type_is_refused():
    with pytest.raises(ValueError, match="not a relationship type"):
        apply_edits(chain(), links=[LinkEdit("A", "C", pred_type="PR_XX")])


def test_adding_a_loop_is_caught_by_the_scheduler_and_named():
    """The engine does not police cycles; the pass does, and it can name one."""
    prog = chain()
    looped = apply_edits(prog, links=[LinkEdit("C", "A")]).programme
    with pytest.raises(CircularLogicError) as caught:
        schedule(looped)
    assert set(caught.value.cycle) == {"A", "B", "C"}


def test_logic_and_activity_changes_apply_together():
    prog = chain()
    result = apply_edits(
        prog,
        edits=[Edit("A", duration_hours=24.0)],
        links=[LinkEdit("A", "B", action="remove")],
    )
    out = schedule(result.programme)

    assert out["A"].early_finish == WED_PM
    assert out["B"].early_start == MON
    assert result.programme.relationships != prog.relationships


def test_the_baseline_logic_is_left_alone():
    prog = chain()
    before = list(prog.relationships)
    apply_edits(prog, links=[LinkEdit("A", "B", action="remove")])
    assert prog.relationships == before
