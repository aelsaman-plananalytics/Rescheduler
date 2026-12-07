"""Level of effort and WBS summary activities: dates read, not computed.

These two activity types do not have a duration that produces their dates.
P6 measures them - a level of effort spans the period its neighbours occupy, a
WBS summary spans the work filed beneath it - and writes the resulting length
back into the duration field afterwards. Reading that field as an input and
scheduling them as ordinary tasks is what this suite exists to stop coming
back, and it was wrong twice over: their own dates were arbitrary, and because
they then drove their successors the error spread into real work.

The shapes here are the ones Programme C contains, with one exception noted at
each test that goes beyond it.
"""

from datetime import datetime

import pytest

from app.engine.scheduler import schedule
from tests.builders import MONDAY, activity, link, programme, wbs_node

TUESDAY = datetime(2027, 1, 5, 8, 0)
FRIDAY = datetime(2027, 1, 8, 8, 0)


def dates(result, code):
    out = result.by_code(code)
    return out.early_start, out.early_finish


# -- level of effort --------------------------------------------------


def test_a_level_of_effort_starts_with_its_predecessor_and_ends_with_its_successor():
    """The shape all twelve of Programme C's take: an SS predecessor opening
    the period and an FS successor closing it."""
    result = schedule(
        programme(
            [
                activity("OPEN", duration=16.0),
                activity("LOE", duration=999.0, task_type="TT_LOE"),
                activity("CLOSE", duration=8.0),
            ],
            [
                link("OPEN", "LOE", "PR_SS"),
                link("OPEN", "CLOSE"),
                link("LOE", "CLOSE"),
            ],
        )
    )
    # OPEN runs Monday and Tuesday; CLOSE follows on Wednesday morning. The
    # level of effort covers that span and ignores its own 999 hours.
    assert dates(result, "LOE") == (MONDAY, datetime(2027, 1, 5, 16, 0))


def test_a_level_of_effort_does_not_drive_its_successor():
    """It is measuring the work, not holding it up.

    Scheduled as an ordinary task the level of effort would finish 999 hours
    out and drag CLOSE with it. CLOSE must land where its real predecessor
    puts it, which is the morning after OPEN finishes.
    """
    result = schedule(
        programme(
            [
                activity("OPEN", duration=16.0),
                activity("LOE", duration=999.0, task_type="TT_LOE"),
                activity("CLOSE", duration=8.0),
            ],
            [
                link("OPEN", "LOE", "PR_SS"),
                link("OPEN", "CLOSE"),
                link("LOE", "CLOSE"),
            ],
        )
    )
    assert dates(result, "CLOSE") == (
        datetime(2027, 1, 6, 8, 0),
        datetime(2027, 1, 6, 16, 0),
    )


def test_a_level_of_effort_opens_with_the_earliest_of_its_predecessors():
    """The earliest, not the latest, and the one place in the pass where that
    is so.

    An ordinary activity waits for all of its predecessors, so the binding one
    is the last. A level of effort is not waiting - the period it measures
    opens as soon as the first thing it attends to can begin. Programme C
    settles it on the one of its twelve that has two finish-to-start
    predecessors, fourteen months apart: P6 starts it with the earlier.
    """
    result = schedule(
        programme(
            [
                activity("EARLY", duration=8.0),
                activity("LATE", duration=40.0),
                activity("LOE", duration=8.0, task_type="TT_LOE"),
                activity("CLOSE", duration=8.0),
            ],
            [
                link("EARLY", "LOE"),
                link("LATE", "LOE"),
                link("LOE", "CLOSE"),
                link("LATE", "CLOSE"),
            ],
        )
    )
    early_start, _ = dates(result, "LOE")
    assert early_start == TUESDAY  # the morning after EARLY, not after LATE


def test_a_level_of_effort_takes_no_part_in_the_project_finish():
    """Its finish is read off the programme; letting it set the programme's
    end would be circular, and P6 does not."""
    result = schedule(
        programme(
            [
                activity("REAL", duration=16.0),
                activity("LOE", duration=999.0, task_type="TT_LOE"),
            ],
            [link("REAL", "LOE", "PR_SS")],
        )
    )
    assert result.project_finish == datetime(2027, 1, 5, 16, 0)


def test_a_span_cannot_close_before_it_opens():
    """The start comes from the predecessors and the finish from the
    successors, and nothing makes the two agree.

    Ten of Programme C's twelve have a predecessor whose late start is years
    beyond their own late finish, and P6 reports the late start and the late
    finish as the same instant in every one.
    """
    result = schedule(
        programme(
            [
                # SLACK has nothing downstream, so its late dates sit at the
                # end of the programme - weeks past where the level of effort
                # it opens has to finish.
                activity("SLACK", duration=8.0),
                activity("LOE", duration=8.0, task_type="TT_LOE"),
                activity("FIRST", duration=8.0),
                activity("CLOSE", duration=8.0),
                activity("LONG", duration=400.0),
            ],
            [
                link("SLACK", "LOE", "PR_SS"),
                link("LOE", "CLOSE"),
                link("FIRST", "CLOSE"),
                link("CLOSE", "LONG"),
            ],
        )
    )
    loe = result.by_code("LOE")
    # The predecessor that opens the span has months of float, so the start it
    # offers lands well past where the successor makes the span close.
    assert result.by_code("SLACK").late_start > loe.late_finish
    assert loe.late_start == loe.late_finish


def test_a_level_of_effort_that_has_started_keeps_its_actual_dates():
    """Nothing measured says what P6 does with a span over work that has
    begun - all eighteen spanning activities in Programme C are unstarted - so
    the recorded fact is left alone rather than overwritten with a guess.
    The limitations panel says so."""
    activities = [
        activity("FIRST", duration=8.0),
        activity("SECOND", duration=8.0),
        activity("LOE", duration=8.0, task_type="TT_LOE"),
        activity("CLOSE", duration=8.0),
    ]
    links = [
        link("FIRST", "SECOND"),
        link("FIRST", "LOE", "PR_SS"),
        link("SECOND", "LOE", "PR_SS"),
        link("SECOND", "CLOSE"),
        link("LOE", "CLOSE"),
    ]
    unstarted = schedule(programme(activities, links))
    # Spanned, the period opens with the earlier of the two, on the Monday.
    assert dates(unstarted, "LOE")[0] == MONDAY

    activities[2] = activity(
        "LOE",
        duration=8.0,
        task_type="TT_LOE",
        status="TK_Active",
        act_start=datetime(2026, 12, 21, 8, 0),
    )
    started = schedule(programme(activities, links))
    # Left where the ordinary pass put it: waiting on both, so the Tuesday.
    assert dates(started, "LOE")[0] == TUESDAY


# -- WBS summary ------------------------------------------------------


def test_a_wbs_summary_spans_the_activities_filed_under_it():
    result = schedule(
        programme(
            [
                activity("FIRST", duration=8.0, wbs_id="w"),
                activity("SECOND", duration=24.0, wbs_id="w"),
                activity("SUMMARY", duration=999.0, task_type="TT_WBS", wbs_id="w"),
            ],
            [link("FIRST", "SECOND")],
            wbs=[wbs_node("w")],
        )
    )
    assert dates(result, "SUMMARY") == (MONDAY, datetime(2027, 1, 7, 16, 0))


def test_a_wbs_summary_ignores_its_own_relationships():
    """Programme C has one with a finish-to-start predecessor that P6 simply
    does not read: the summary starts where the earliest activity in its
    branch starts, long before that predecessor finishes."""
    result = schedule(
        programme(
            [
                activity("BEFORE", duration=40.0),
                activity("INSIDE", duration=8.0, wbs_id="w"),
                activity("SUMMARY", duration=8.0, task_type="TT_WBS", wbs_id="w"),
            ],
            [link("BEFORE", "SUMMARY")],
            wbs=[wbs_node("w")],
        )
    )
    assert dates(result, "SUMMARY") == (MONDAY, datetime(2027, 1, 4, 16, 0))


def test_a_wbs_summary_reaches_into_the_nodes_beneath_its_own():
    """The branch, not the node. Five of Programme C's six sit on a node that
    holds activities directly; the sixth sits on a parent whose own node is
    empty, and reading only that node would leave it with no dates at all."""
    result = schedule(
        programme(
            [
                activity("DEEP", duration=16.0, wbs_id="child"),
                activity("SUMMARY", duration=8.0, task_type="TT_WBS", wbs_id="parent"),
            ],
            wbs=[wbs_node("parent"), wbs_node("child", parent_wbs_id="parent")],
        )
    )
    assert dates(result, "SUMMARY") == (MONDAY, datetime(2027, 1, 5, 16, 0))


def test_one_wbs_summary_does_not_span_another():
    """Otherwise the answer would depend on which of the two was computed
    first. Programme C has a node carrying two of them, and P6 gives both the
    same dates as each other."""
    result = schedule(
        programme(
            [
                activity("WORK", duration=16.0, wbs_id="w"),
                activity("ONE", duration=999.0, task_type="TT_WBS", wbs_id="w"),
                activity("TWO", duration=999.0, task_type="TT_WBS", wbs_id="w"),
            ],
            wbs=[wbs_node("w")],
        )
    )
    assert dates(result, "ONE") == dates(result, "TWO")
    assert dates(result, "ONE") == (MONDAY, datetime(2027, 1, 5, 16, 0))


@pytest.mark.parametrize("task_type", ["TT_LOE", "TT_WBS"])
def test_a_spanning_activity_with_nothing_to_span_is_left_alone(task_type):
    """No predecessors, no successors, nothing filed beneath it. The ordinary
    pass has already given it dates from its duration, and those are a better
    answer than none at all."""
    result = schedule(
        programme([activity("ALONE", duration=8.0, task_type=task_type)])
    )
    assert dates(result, "ALONE") == (MONDAY, datetime(2027, 1, 4, 16, 0))
