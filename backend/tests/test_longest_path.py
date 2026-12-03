"""Criticality by longest path rather than by total float.

These are two different questions, and a programme can answer them
differently. `critical_path_type` decides which one the tool asks.
"""

from datetime import datetime

from app.engine.scheduler import schedule
from tests.builders import activity, link, programme

WED = datetime(2027, 1, 6, 8, 0)


def fork(**kwargs):
    """A (1 day) and B (3 days) both feed C, so A carries 16 hours of float."""
    return programme(
        [activity("A"), activity("B", duration=24.0), activity("C")],
        [link("A", "C"), link("B", "C")],
        **kwargs,
    )


def test_the_longest_path_is_the_chain_that_sets_the_end_date():
    out = schedule(fork())
    assert out.longest_path == {"B", "C"}


def test_it_is_computed_whatever_the_criticality_setting_says():
    """So the two definitions can be compared on any programme."""
    by_float = schedule(fork(critical_path_type="CT_TotFloat"))
    by_path = schedule(fork(critical_path_type="CT_LongestPath"))
    assert by_float.longest_path == by_path.longest_path == {"B", "C"}


def test_a_float_threshold_makes_the_two_definitions_disagree():
    """The case the setting exists for.

    With the threshold at two days, A's sixteen hours of float put it inside
    the critical set by total float - but A does not determine the end date,
    so it is not on the longest path. P6 answers this question whichever way
    `critical_path_type` says, and so does this.
    """
    lenient = schedule(fork(critical_path_type="CT_TotFloat", critical_hours=16.0))
    assert {code for code in "ABC" if lenient[code].is_critical} == {"A", "B", "C"}

    strict = schedule(fork(critical_path_type="CT_LongestPath", critical_hours=16.0))
    assert {code for code in "ABC" if strict[code].is_critical} == {"B", "C"}


def test_the_path_stops_at_an_activity_pinned_by_a_constraint():
    """A constraint, not a predecessor, is what holds a pinned activity.

    So the chain ends there - nothing upstream of it is setting the end date
    any more, which is the whole point of walking driving relationships rather
    than simply collecting everything with no float.
    """
    out = schedule(
        programme(
            [
                activity("A"),
                activity("B", cstr_type="CS_MSOA", cstr_date=WED),
                activity("C"),
            ],
            [link("A", "B"), link("B", "C")],
            critical_path_type="CT_LongestPath",
        )
    )
    assert out.longest_path == {"B", "C"}
    assert not out["A"].is_critical


def test_the_path_stops_at_the_data_date():
    """An activity sitting at the data date is not driven by logic at all."""
    out = schedule(programme([activity("A"), activity("B")], [link("A", "B")]))
    assert out.longest_path == {"A", "B"}

    alone = schedule(programme([activity("A")]))
    assert alone.longest_path == {"A"}


def test_a_finish_to_finish_driver_is_on_the_path():
    """Driving is about which relationship won, not which type it was."""
    out = schedule(
        programme(
            [activity("A", duration=24.0), activity("B")],
            [link("A", "B", "PR_FF")],
        )
    )
    assert out.longest_path == {"A", "B"}
