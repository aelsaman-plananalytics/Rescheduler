"""As late as possible: the activity slides forward until its float is gone.

P6's wording is "as late as possible without delaying successor activities",
and Programme C says exactly what that means. All 363 of its as-late-as-
possible activities carry a free float of zero - the activity is pushed
forward by the gap in front of it and not an hour further.

The dates this costs are not confined to the activity itself. Scheduled as
early as their logic allowed, these 363 pulled their whole downstream with
them; putting them where P6 puts them took the programme from 11,693 early
starts right to 12,038 of 12,062.
"""

from datetime import datetime

from app.engine.scheduler import schedule
from tests.builders import MONDAY, activity, link, programme


def alap(task_code: str, **kwargs):
    return activity(task_code, cstr_type="CS_ALAP", **kwargs)


def test_an_alap_activity_ends_where_its_successor_begins():
    """FIRST has four days of room before LATER needs it. P6 gives it none."""
    result = schedule(
        programme(
            [
                alap("FIRST", duration=8.0),
                activity("GATE", duration=40.0),
                activity("LATER", duration=8.0),
            ],
            [link("FIRST", "LATER"), link("GATE", "LATER")],
        )
    )
    first = result.by_code("FIRST")
    assert first.early_start == datetime(2027, 1, 8, 8, 0)  # the Friday
    assert first.early_finish == datetime(2027, 1, 8, 16, 0)
    assert first.free_float == 0.0


def test_an_alap_activity_does_not_push_its_successor():
    """The slide consumes free float and stops. Taking one hour more would
    move the successor, which is the thing P6's wording rules out."""
    result = schedule(
        programme(
            [
                alap("FIRST", duration=8.0),
                activity("GATE", duration=40.0),
                activity("LATER", duration=8.0),
            ],
            [link("FIRST", "LATER"), link("GATE", "LATER")],
        )
    )
    later = result.by_code("LATER")
    assert later.early_start == datetime(2027, 1, 11, 8, 0)  # the Monday after


def test_a_start_to_start_successor_holds_the_alap_start_rather_than_its_finish():
    """The gap is measured to whichever end of the successor the relationship
    drives, so an SS link pins the start and leaves the finish to follow from
    the duration."""
    result = schedule(
        programme(
            [
                alap("LEAD", duration=8.0),
                activity("GATE", duration=40.0),
                activity("TOGETHER", duration=8.0),
            ],
            [
                link("LEAD", "TOGETHER", "PR_SS"),
                link("GATE", "TOGETHER"),
            ],
        )
    )
    lead = result.by_code("LEAD")
    together = result.by_code("TOGETHER")
    assert lead.early_start == together.early_start
    assert lead.free_float == 0.0


def test_an_alap_milestone_lands_on_its_successors_start():
    """344 of Programme C's 363 are milestones, so the zero-duration case is
    the common one rather than the corner."""
    result = schedule(
        programme(
            [
                alap("FLAG", duration=0.0, task_type="TT_Mile"),
                activity("GATE", duration=40.0),
                activity("AFTER", duration=8.0),
            ],
            [
                link("FLAG", "AFTER", "PR_SS"),
                link("GATE", "AFTER"),
            ],
        )
    )
    flag = result.by_code("FLAG")
    assert flag.early_start == flag.early_finish == datetime(2027, 1, 11, 8, 0)


def test_the_slide_stops_at_the_earliest_of_several_successors():
    """One successor with room and one without: the one without decides."""
    result = schedule(
        programme(
            [
                alap("FIRST", duration=8.0),
                activity("SOON", duration=8.0),
                activity("GATE", duration=40.0),
                activity("LATE", duration=8.0),
            ],
            [
                link("FIRST", "SOON"),
                link("FIRST", "LATE"),
                link("GATE", "LATE"),
            ],
        )
    )
    first = result.by_code("FIRST")
    assert first.early_start == MONDAY  # SOON follows immediately; no room at all
    assert first.free_float == 0.0


def test_an_alap_activity_whose_successor_is_also_alap_slides_after_it():
    """Taking the successors first means each one is pushed against
    neighbours that have finished moving. Done the other way round, UPSTREAM
    would measure its gap against a DOWNSTREAM that had not slid yet and stop
    short."""
    result = schedule(
        programme(
            [
                alap("UPSTREAM", duration=8.0),
                alap("DOWNSTREAM", duration=8.0),
                activity("GATE", duration=40.0),
                activity("END", duration=8.0),
            ],
            [
                link("UPSTREAM", "DOWNSTREAM"),
                link("DOWNSTREAM", "END"),
                link("GATE", "END"),
            ],
        )
    )
    # GATE runs Monday to Friday, so END starts the Monday after. DOWNSTREAM
    # takes the Friday and UPSTREAM the Thursday.
    assert result.by_code("DOWNSTREAM").early_start == datetime(2027, 1, 8, 8, 0)
    assert result.by_code("UPSTREAM").early_start == datetime(2027, 1, 7, 8, 0)


def test_an_alap_activity_with_no_successor_goes_to_its_late_dates():
    """Nothing to be early for and nothing to be late against, so the only
    reading left of "as late as possible" is the backward pass's own ceiling.
    Programme C has no such activity, which is why the limitations check calls
    this one unproven."""
    result = schedule(
        programme(
            [
                activity("GATE", duration=40.0),
                alap("LOOSE", duration=8.0),
            ],
        )
    )
    loose = result.by_code("LOOSE")
    assert loose.early_start == loose.late_start
    assert loose.early_finish == loose.late_finish == datetime(2027, 1, 8, 16, 0)


def test_an_alap_activity_that_has_started_is_left_where_it_is():
    """A slide over work already in progress is a path nothing has measured -
    all 363 were still to start - so the ordinary pass's answer stands."""
    activities = [
        activity("GATE", duration=40.0),
        activity("LATER", duration=8.0),
        alap("FIRST", duration=8.0),
    ]
    links = [link("FIRST", "LATER"), link("GATE", "LATER")]
    assert schedule(programme(activities, links)).by_code("FIRST").early_start == (
        datetime(2027, 1, 8, 8, 0)
    )

    activities[2] = alap(
        "FIRST", duration=8.0, status="TK_Active", act_start=MONDAY
    )
    held = schedule(programme(activities, links)).by_code("FIRST")
    assert held.early_start == MONDAY


def test_an_alap_activity_joins_the_longest_path_it_slides_onto():
    """Sliding into the gap in front of an activity makes you the thing it is
    now waiting for, and the longest path is built from who drives whom. The
    driving sets the forward sweep recorded are rebuilt once anything moves."""
    result = schedule(
        programme(
            [
                alap("FIRST", duration=8.0),
                activity("GATE", duration=40.0),
                activity("LATER", duration=8.0),
            ],
            [link("FIRST", "LATER"), link("GATE", "LATER")],
            critical_path_type="CT_LongestPath",
        )
    )
    assert "FIRST" in result.longest_path
