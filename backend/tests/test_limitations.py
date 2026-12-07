"""What the tool admits it cannot do with a given programme.

The point of this check is that a wrong schedule looks exactly like a right
one. These tests are mostly about the two cases that matter either way: a
programme fully inside what has been proved says nothing, and a programme
using something unimplemented says so loudly.
"""

from datetime import datetime

import pytest

from app.engine.limitations import UNSUPPORTED, UNVERIFIED, check_support
from app.parsing import parse_programme
from tests.builders import NO_WEEK_OF_ITS_OWN, activity, calendar, link, programme

WED = datetime(2027, 1, 6, 8, 0)


def codes(prog) -> set[str]:
    return {limit.code for limit in check_support(prog)}


def severity(prog, code) -> str:
    return next(limit.severity for limit in check_support(prog) if limit.code == code)


# -- the two cases that matter ----------------------------------------


def test_a_plain_programme_has_nothing_to_report():
    assert check_support(programme([activity("A"), activity("B")], [link("A", "B")])) == []


def test_the_real_programme_is_entirely_within_what_was_proved(programme_a_xer):
    """Programme A is what the engine was validated against, to the hour.

    If this ever reports something, either the checker has become too eager or
    the engine has stopped covering the one programme it is known to match.
    """
    assert check_support(parse_programme(programme_a_xer)) == []


# -- things that will be wrong ----------------------------------------


@pytest.mark.parametrize(
    "build,code",
    [
        (
            lambda: programme([activity("A", cstr_type="CS_ALAP", cstr_date=WED)]),
            "alap",
        ),
        (
            lambda: programme(
                [activity("A", expect_end=WED)], use_expect_end=True
            ),
            "expected_finish",
        ),
        (lambda: programme([activity("A", suspend=WED)]), "suspend_resume"),
        (
            lambda: programme(
                [activity("A")], retained_logic=False, progress_override=False
            ),
            "actual_dates_mode",
        ),
        (lambda: programme([activity("A")], open_critical=True), "open_ends_critical"),
        (
            lambda: programme(
                [activity("A")], enable_multiple_longest_path_calc=True
            ),
            "multiple_float_paths",
        ),
    ],
)
def test_unimplemented_features_are_reported_as_unsupported(build, code):
    prog = build()
    assert code in codes(prog)
    assert severity(prog, code) == UNSUPPORTED


def test_the_message_says_how_many_activities_are_affected():
    prog = programme(
        [
            activity("A", cstr_type="CS_ALAP", cstr_date=WED),
            activity("B", cstr_type="CS_ALAP", cstr_date=WED),
        ]
    )
    limit = next(limit for limit in check_support(prog) if limit.code == "alap")
    assert limit.count == 2
    assert "2 activities are set as-late-as-possible" in limit.message
    assert limit.is_blocking


# -- things that are implemented but unproven -------------------------


@pytest.mark.parametrize(
    "build,code",
    [
        (lambda: programme([activity("A")], float_type="FT_SF"), "start_float"),
        (
            lambda: programme(
                [activity("A")], calendar_on_relationship_lag="rcal_24Hour"
            ),
            "lag_calendar",
        ),
        (
            lambda: programme([activity("A")], critical_path_type="CT_LongestPath"),
            "longest_path",
        ),
        (lambda: programme([activity("A")], must_finish_by=WED), "must_finish_by"),
        (
            lambda: programme(
                [activity("A"), activity("B", clndr_id="2")],
                calendars={
                    "1": calendar("1"),
                    # No week of its own, so the inheritance code decides its
                    # working time - the case nothing has measured.
                    "2": calendar("2", base_clndr_id="1", clndr_data=NO_WEEK_OF_ITS_OWN),
                },
            ),
            "derived_calendars",
        ),
        (
            lambda: programme(
                [activity("A", cstr_type="CS_MANDSTART", cstr_date=WED)]
            ),
            "mandatory_constraints",
        ),
    ],
)
def test_unproven_paths_are_reported_as_unverified(build, code):
    prog = build()
    assert code in codes(prog)
    assert severity(prog, code) == UNVERIFIED
    assert not next(
        limit for limit in check_support(prog) if limit.code == code
    ).is_blocking


def test_the_synthetic_fixture_flags_its_own_one_oddity(minimal_xer):
    """It was built with a second calendar and an external predecessor.

    Only the external predecessor is reported now. Its second calendar stands
    on its own rather than being built on the first, and a programme with
    three such calendars has since been reproduced against P6 exactly - so
    there is nothing left to warn about.
    """
    assert codes(parse_programme(minimal_xer)) == {"external_links"}


# -- the two false alarms that this checker started life with ---------


def test_an_expected_finish_flag_with_no_dates_is_not_reported():
    """Programme A sets sched_use_expect_end_flag=Y and carries no such date.

    The flag alone changes nothing, so warning about it would be noise on a
    programme the engine reproduces exactly.
    """
    assert "expected_finish" not in codes(programme([activity("A")], use_expect_end=True))


def test_the_lag_early_start_flag_is_not_reported_at_all():
    """Programme A sets it, has SS links with started predecessors and lags up to 232
    hours, and the pass still matches P6 on all 243 activities. Warning about
    it would be warning about verified behaviour. See decisions 28.
    """
    assert "lag_early_start" not in codes(programme([activity("A")], lag_early_start=True))


# -- ordering ---------------------------------------------------------


def test_what_will_be_wrong_is_listed_before_what_is_merely_unproven():
    prog = programme(
        [
            activity("A", cstr_type="CS_ALAP", cstr_date=WED),
            activity("B", clndr_id="2"),
        ],
        calendars={"1": calendar("1"), "2": calendar("2")},
        float_type="FT_SF",
    )
    assert [limit.severity for limit in check_support(prog)][0] == UNSUPPORTED
    assert check_support(prog)[0].code == "alap"


def test_the_messages_read_properly_for_a_single_item():
    """These messages are the whole product of this check; "1 relationships"
    undercuts the one thing they are there to do."""
    one = programme([activity("A", cstr_type="CS_ALAP", cstr_date=WED)])
    message = next(limit for limit in check_support(one) if limit.code == "alap").message
    assert message.startswith("1 activity is set as-late-as-possible")

    two = programme(
        [
            activity("A", cstr_type="CS_ALAP", cstr_date=WED),
            activity("B", cstr_type="CS_ALAP", cstr_date=WED),
        ]
    )
    message = next(limit for limit in check_support(two) if limit.code == "alap").message
    assert message.startswith("2 activities are set as-late-as-possible")


def test_a_setting_the_tool_does_not_recognise_is_unsupported_not_unproven():
    """Saying "implemented, just unverified" about a value that is ignored
    overstates what the tool does, which is the one thing this check exists
    to prevent."""
    odd_lag = programme([activity("A")], calendar_on_relationship_lag="rcal_Invented")
    assert severity(odd_lag, "lag_calendar_unknown") == UNSUPPORTED
    assert "lag_calendar" not in codes(odd_lag)

    odd_critical = programme([activity("A")], critical_path_type="CT_Invented")
    assert severity(odd_critical, "criticality_unknown") == UNSUPPORTED


def test_the_recognised_settings_are_not_flagged_as_unknown():
    for mode in ("rcal_Predecessor", "rcal_Successor", "rcal_24Hour", "rcal_Project"):
        prog = programme([activity("A")], calendar_on_relationship_lag=mode)
        assert "lag_calendar_unknown" not in codes(prog), mode
    for kind in ("CT_TotFloat", "CT_LongestPath"):
        prog = programme([activity("A")], critical_path_type=kind)
        assert "criticality_unknown" not in codes(prog), kind
