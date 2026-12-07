"""The CPM pass on networks small enough to reason about by hand.

Every date here is on a Monday-to-Friday, 08:00-16:00 calendar, with the data
date at midnight on Monday 4 January 2027. The boundary conventions these pin
down are the ones the Programme A comparison exercises on 243 real activities.
"""

import pytest

from dataclasses import replace
from datetime import datetime

from app.engine.scheduler import schedule
from app.parsing.model import P6Result
from tests.builders import activity, link, programme

MON = datetime(2027, 1, 4, 8, 0)
MON_PM = datetime(2027, 1, 4, 16, 0)
TUE = datetime(2027, 1, 5, 8, 0)
TUE_PM = datetime(2027, 1, 5, 16, 0)
WED = datetime(2027, 1, 6, 8, 0)
WED_PM = datetime(2027, 1, 6, 16, 0)
THU = datetime(2027, 1, 7, 8, 0)
THU_PM = datetime(2027, 1, 7, 16, 0)
FRI_PM_BEFORE = datetime(2027, 1, 1, 16, 0)


def test_an_activity_with_no_logic_starts_at_the_data_date():
    """Midnight is not working time, so the first working instant is 08:00."""
    out = schedule(programme([activity("A")]))["A"]
    assert (out.early_start, out.early_finish) == (MON, MON_PM)


def test_an_fs_successor_starts_the_next_morning():
    """The predecessor finishes at the shift end; the successor cannot start there."""
    prog = programme([activity("A"), activity("B")], [link("A", "B")])
    out = schedule(prog)
    assert (out["A"].early_start, out["A"].early_finish) == (MON, MON_PM)
    assert (out["B"].early_start, out["B"].early_finish) == (TUE, TUE_PM)


def test_a_finish_milestone_stays_at_the_shift_end():
    """decisions.md 18 - it marks work ending, so it is not pushed to the morning."""
    prog = programme(
        [activity("A"), activity("M", duration=0.0, task_type="TT_FinMile")],
        [link("A", "M")],
    )
    out = schedule(prog)["M"]
    assert out.early_start == out.early_finish == MON_PM


def test_a_start_milestone_is_pushed_to_the_morning():
    """The counterpart: it marks work beginning, and no work remains at 16:00."""
    prog = programme(
        [activity("A"), activity("M", duration=0.0, task_type="TT_Mile")],
        [link("A", "M")],
    )
    out = schedule(prog)["M"]
    assert out.early_start == out.early_finish == TUE


def test_lag_is_measured_in_working_hours():
    """Eight hours of lag is one working day, not twenty-four elapsed hours."""
    prog = programme([activity("A"), activity("B")], [link("A", "B", lag=8.0)])
    assert schedule(prog)["B"].early_start == WED


def test_start_to_start_drives_the_successor_start():
    prog = programme(
        [activity("A", duration=16.0), activity("B")],
        [link("A", "B", "PR_SS", lag=8.0)],
    )
    out = schedule(prog)
    assert out["A"].early_start == MON
    assert out["B"].early_start == TUE


def test_finish_to_finish_drives_the_successor_finish():
    prog = programme(
        [activity("A", duration=16.0), activity("B")],
        [link("A", "B", "PR_FF")],
    )
    out = schedule(prog)
    assert out["A"].early_finish == TUE_PM
    assert (out["B"].early_start, out["B"].early_finish) == (TUE, TUE_PM)


def test_start_to_finish_drives_the_successor_finish_from_the_predecessor_start():
    """SF is rare and reads oddly: B must finish no earlier than A starts.

    A is held to Wednesday by a constraint, so B finishes at Wednesday 08:00
    - the moment it is driven to, not the previous evening. Tuesday 16:00 is
    the same instant in work-hour terms and is what this asserted until
    Programme C measured it: four of its activities are driven to a shift
    start this way, three by a start-to-finish link and one by an
    eighty-three-week finish-to-finish, and P6 writes 08:00 for every one.
    """
    prog = programme(
        [activity("A", cstr_type="CS_MSOA", cstr_date=WED), activity("B")],
        [link("A", "B", "PR_SF")],
    )
    out = schedule(prog)
    assert out["A"].early_start == WED
    assert (out["B"].early_start, out["B"].early_finish) == (TUE, WED)


def test_a_completed_predecessor_drives_from_its_actual_finish():
    """decisions.md 19. Its actual finish is long past, so the data date governs."""
    done = activity(
        "A",
        status="TK_Complete",
        act_start=datetime(2026, 6, 1, 8, 0),
        act_end=datetime(2026, 6, 2, 16, 0),
    )
    prog = programme([done, activity("B")], [link("A", "B")])
    out = schedule(prog)
    assert out["A"].early_finish == datetime(2026, 6, 2, 16, 0)
    assert out["B"].early_start == MON


def test_p6_stored_results_are_never_read():
    """The oracle is quarantined on Activity.p6 - filling it must change nothing.

    This is the guard behind decisions.md 2 and 19: P6 writes the data date
    into early_end_date for completed work, so a pass that reached for that
    field would schedule from a date that is not a real finish.
    """
    build = lambda: programme(
        [activity("A"), activity("B")], [link("A", "B")]
    )
    clean = schedule(build())

    poisoned = build()
    for a in poisoned.activities.values():
        a.p6 = P6Result(
            early_start_date=datetime(2030, 1, 1, 8, 0),
            early_end_date=datetime(2030, 1, 1, 16, 0),
            late_start_date=datetime(2030, 1, 1, 8, 0),
            late_end_date=datetime(2030, 1, 1, 16, 0),
            total_float_hr_cnt=-999.0,
        )
    after = schedule(poisoned)

    for task_id in ("A", "B"):
        assert after[task_id] == clean[task_id]


def test_a_start_on_or_after_constraint_delays_the_start():
    prog = programme([activity("A", cstr_type="CS_MSOA", cstr_date=WED)])
    out = schedule(prog)["A"]
    assert (out.early_start, out.early_finish) == (WED, WED_PM)


def test_a_finish_on_or_after_constraint_keeps_its_own_time_of_day():
    """decisions.md 16 - the constraint date carries a time, and it is honoured."""
    noon = datetime(2027, 1, 7, 12, 0)
    prog = programme(
        [activity("M", duration=0.0, task_type="TT_FinMile",
                  cstr_type="CS_MEOA", cstr_date=noon)]
    )
    assert schedule(prog)["M"].early_finish == noon


def test_a_mandatory_start_overrides_logic_and_goes_negative():
    """A hard constraint pulls the successor back before its predecessor ends."""
    prog = programme(
        [activity("A", duration=16.0),
         activity("B", cstr_type="CS_MANDSTART", cstr_date=MON)],
        [link("A", "B")],
    )
    out = schedule(prog)
    assert out["A"].early_finish == TUE_PM
    assert out["B"].early_start == MON


def test_the_backward_pass_mirrors_the_forward_one():
    """A chain with no slack: every late date equals its early date."""
    prog = programme([activity("A"), activity("B")], [link("A", "B")])
    out = schedule(prog)
    assert (out["A"].late_start, out["A"].late_finish) == (MON, MON_PM)
    assert (out["B"].late_start, out["B"].late_finish) == (TUE, TUE_PM)
    assert out["A"].total_float == out["B"].total_float == 0.0
    assert out["A"].is_critical and out["B"].is_critical


def test_float_appears_on_the_shorter_of_two_paths():
    prog = programme(
        [activity("A"), activity("B", duration=24.0), activity("C")],
        [link("A", "C"), link("B", "C")],
    )
    out = schedule(prog)
    assert out["C"].early_start == THU
    assert out["B"].total_float == 0.0
    assert out["A"].total_float == 16.0
    assert out["A"].free_float == 16.0
    assert out["B"].is_critical and not out["A"].is_critical


def test_a_must_finish_by_date_produces_negative_float():
    """P6 never clamps float at zero, and neither does this."""
    prog = programme([activity("A")], must_finish_by=FRI_PM_BEFORE)
    out = schedule(prog)["A"]
    assert out.late_finish == FRI_PM_BEFORE
    assert out.total_float == -8.0
    assert out.is_critical


def test_free_float_is_the_slack_before_a_successor_moves():
    prog = programme(
        [activity("A"), activity("B", duration=24.0), activity("C")],
        [link("A", "C"), link("B", "C")],
    )
    out = schedule(prog)
    assert out["B"].free_float == 0.0
    assert out["C"].free_float == out["C"].total_float


def test_progress_override_drops_logic_into_started_work():
    """Retained logic holds the successor; progress override lets it run."""
    started = activity("B", status="TK_Active", act_start=datetime(2026, 12, 1, 8, 0))
    pair = [activity("A", duration=16.0), started]
    retained = schedule(programme(pair, [link("A", "B")], retained_logic=True))
    overridden = schedule(
        programme(pair, [link("A", "B")], retained_logic=False, progress_override=True)
    )
    assert retained["B"].early_start == WED
    assert overridden["B"].early_start == MON


def test_an_activity_whose_calendar_is_missing_says_so():
    from app.engine.calendars import CalendarError

    prog = programme([activity("A", clndr_id="nope")])
    with pytest.raises(CalendarError, match="not in this file"):
        schedule(prog)
