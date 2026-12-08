"""Activity % complete, read the way each activity's percent complete type says."""

from dataclasses import replace

from app.api.schemas import _percent_complete
from builders import activity


def in_progress(kind: str, original=80.0, remaining=20.0, physical=10.0):
    return replace(
        activity("A", status="TK_Active"),
        complete_pct_type=kind,
        target_drtn_hr_cnt=original,
        remain_drtn_hr_cnt=remaining,
        phys_complete_pct=physical,
    )


def test_duration_is_how_much_of_the_original_is_used_up():
    assert _percent_complete(in_progress("CP_Drtn")) == 75


def test_physical_is_whatever_was_entered():
    assert _percent_complete(in_progress("CP_Phys")) == 10


def test_units_is_left_blank_rather_than_guessed():
    """It needs the resource assignments, which are not read."""
    assert _percent_complete(in_progress("CP_Units")) is None


def test_an_overrun_is_not_negative():
    assert _percent_complete(in_progress("CP_Drtn", remaining=120.0)) == 0


def test_the_status_settles_the_two_ends():
    done = replace(in_progress("CP_Units"), status_code="TK_Complete")
    waiting = replace(in_progress("CP_Units"), status_code="TK_NotStart")
    assert _percent_complete(done) == 100
    assert _percent_complete(waiting) == 0


def test_physical_progress_entered_before_the_start_is_kept():
    early = replace(in_progress("CP_Phys", physical=5.0), status_code="TK_NotStart")
    assert _percent_complete(early) == 5