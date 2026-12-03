"""Ordering the network, and refusing to schedule a cyclic one."""

import pytest

from app.engine.network import CircularLogicError, build_network
from app.parsing.model import Relationship
from tests.builders import activity, link, programme


def test_predecessors_come_before_successors():
    prog = programme(
        [activity("A"), activity("B"), activity("C")],
        [link("A", "B"), link("B", "C")],
    )
    order = build_network(prog).order
    assert order.index("A") < order.index("B") < order.index("C")


def test_both_directions_are_indexed():
    prog = programme(
        [activity("A"), activity("B"), activity("C")],
        [link("A", "C"), link("B", "C")],
    )
    net = build_network(prog)
    assert {r.pred_task_id for r in net.predecessors_of("C")} == {"A", "B"}
    assert [r.task_id for r in net.successors_of("A")] == ["C"]
    assert net.successors_of("C") == ()


def test_a_loop_is_refused_and_named():
    """P6 reports circular logic and declines to schedule; so do we.

    Returning dates for a cyclic network is the worse failure - they look
    ordinary and nothing tells the user they are meaningless.
    """
    prog = programme(
        [activity("A"), activity("B"), activity("C")],
        [link("A", "B"), link("B", "C"), link("C", "A")],
    )
    with pytest.raises(CircularLogicError) as caught:
        build_network(prog)
    assert set(caught.value.cycle) == {"A", "B", "C"}
    assert "circular logic" in str(caught.value)


def test_an_activity_that_depends_on_itself_is_a_loop():
    prog = programme([activity("A")], [link("A", "A")])
    with pytest.raises(CircularLogicError):
        build_network(prog)


def test_a_loop_is_caught_even_beside_a_schedulable_chain():
    prog = programme(
        [activity("A"), activity("B"), activity("X"), activity("Y")],
        [link("A", "B"), link("X", "Y"), link("Y", "X")],
    )
    with pytest.raises(CircularLogicError) as caught:
        build_network(prog)
    assert set(caught.value.cycle) == {"X", "Y"}


def test_an_external_predecessor_does_not_break_the_ordering():
    """The predecessor is not in this file, so there is no node to order against."""
    external = Relationship(
        task_id="A",
        pred_task_id="NOT-IN-FILE",
        pred_type="PR_FS",
        lag_hr_cnt=0.0,
        proj_id="P",
        pred_proj_id="OTHER",
    )
    prog = programme([activity("A")], [external])
    assert external.is_external
    net = build_network(prog)
    assert net.order == ("A",)
    assert len(net.predecessors_of("A")) == 1


def test_relationships_to_absent_activities_are_dropped():
    prog = programme([activity("A")], [link("A", "GONE")])
    net = build_network(prog)
    assert net.order == ("A",)
    assert net.successors_of("A") == ()


def test_an_activity_downstream_of_a_loop_is_not_named_as_its_own_predecessor():
    """D is stuck because the loop upstream never resolves, but it is not in it.

    Walking successors from D dead-ends - it has no stuck successor - and the
    first version of this reported "D -> D", a loop that does not exist, for
    an activity the user could do nothing about.
    """
    prog = programme(
        [activity("A"), activity("B"), activity("C"), activity("D")],
        [link("A", "B"), link("B", "C"), link("C", "A"), link("C", "D")],
    )
    with pytest.raises(CircularLogicError) as caught:
        build_network(prog)

    assert set(caught.value.cycle) == {"A", "B", "C"}
    assert "D" not in caught.value.cycle


def test_the_loop_is_named_in_driving_order_and_closes_on_itself():
    prog = programme(
        [activity("A"), activity("B"), activity("C")],
        [link("A", "B"), link("B", "C"), link("C", "A")],
    )
    with pytest.raises(CircularLogicError) as caught:
        build_network(prog)

    cycle = caught.value.cycle
    assert cycle[0] == cycle[-1]
    assert len(cycle) == 4
    # Each step is a real relationship, in the direction it drives.
    pairs = set(zip(cycle, cycle[1:]))
    assert pairs == {("A", "B"), ("B", "C"), ("C", "A")}
