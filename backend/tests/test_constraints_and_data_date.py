"""Moves behave as they would in P6: a date only sticks if a constraint holds it,
and nothing is scheduled before the data date.

The synthetic five-day calendar runs Monday to Friday, 08:00 to 16:00, and the
data date is Monday 4 January 2027.
"""

from datetime import datetime

import pytest

from app.engine.edits import CONSTRAINTS, Edit, apply_edit
from app.engine.scheduler import schedule
from builders import activity, link, programme

MON = datetime(2027, 1, 4, 8, 0)
WED = datetime(2027, 1, 6, 8, 0)
NEXT_MON = datetime(2027, 1, 11, 8, 0)
BEFORE_DATA_DATE = datetime(2026, 12, 28, 8, 0)


def chain():
    """A (2d) -> B (1d), so B starts Wednesday on logic alone."""
    return programme(
        [activity("A", duration=16), activity("B", duration=8)],
        [link("A", "B")],
    )


def run(prog, *edits):
    result = apply_edits_one(prog, *edits)
    return result, schedule(result.programme)


def apply_edits_one(prog, *edits):
    from app.engine.edits import apply_edits

    return apply_edits(prog, edits)


# -- with no constraint, P6 puts it back ---------------------------------


def test_a_later_date_with_no_constraint_is_pulled_back_to_its_logic():
    result, after = run(chain(), Edit("B", NEXT_MON))
    assert after["B"].early_start == WED
    assert [p.task_code for p in result.pulled_back] == ["B"]
    # The programme itself is untouched: no constraint was written.
    assert result.programme.activities["B"].cstr_type is None


def test_a_date_before_the_data_date_is_pulled_forward_to_it():
    result, after = run(chain(), Edit("A", BEFORE_DATA_DATE))
    assert after["A"].early_start == MON
    assert [p.task_code for p in result.pulled_back] == ["A"]


def test_a_constrained_move_is_not_reported_as_pulled_back():
    result, after = run(chain(), Edit("B", NEXT_MON, constraint="CS_MSOA"))
    assert after["B"].early_start == NEXT_MON
    assert result.pulled_back == ()


def test_a_plain_move_leaves_an_existing_constraint_alone():
    prog = programme(
        [activity("A", duration=16, cstr_type="CS_MSOA", cstr_date=WED)],
    )
    result, after = run(prog, Edit("A", NEXT_MON))
    assert result.programme.activities["A"].cstr_type == "CS_MSOA"
    assert result.replaced == ()
    assert after["A"].early_start == WED


# -- each constraint -----------------------------------------------------


def test_start_on_or_after_holds_a_later_date_and_gives_way_to_logic():
    _, later = run(chain(), Edit("B", NEXT_MON, constraint="CS_MSOA"))
    _, earlier = run(chain(), Edit("B", MON, constraint="CS_MSOA"))
    assert later["B"].early_start == NEXT_MON
    assert earlier["B"].early_start == WED


def test_start_on_holds_the_date_both_ways():
    _, after = run(chain(), Edit("B", NEXT_MON, constraint="CS_MSO"))
    assert after["B"].early_start == after["B"].late_start == NEXT_MON


def test_mandatory_start_overrides_the_logic():
    _, after = run(chain(), Edit("B", datetime(2027, 1, 5, 8, 0), constraint="CS_MANDSTART"))
    # A finishes Tuesday 16:00, but B is told to start Tuesday morning.
    assert after["B"].early_start == datetime(2027, 1, 5, 8, 0)


def test_start_on_or_before_caps_the_late_start():
    """It does nothing to the early dates; it takes float away."""
    prog = programme(
        [activity("A", duration=16), activity("B", duration=8), activity("LONG", duration=80)],
        [link("A", "B")],
    )
    before = schedule(prog)
    _, after = run(prog, Edit("B", WED, constraint="CS_MSOB"))
    assert after["B"].early_start == before["B"].early_start == WED
    assert before["B"].total_float > 0
    assert after["B"].late_start == WED
    assert after["B"].total_float == 0


def test_finish_on_or_before_caps_the_late_finish():
    prog = programme([activity("A", duration=16), activity("LONG", duration=80)])
    _, after = run(prog, Edit("A", datetime(2027, 1, 5, 16, 0), anchor="finish",
                              constraint="CS_MEOB"))
    assert after["A"].late_finish == datetime(2027, 1, 5, 16, 0)
    assert after["A"].total_float == 0


def test_finish_on_or_after_holds_a_later_finish():
    _, after = run(chain(), Edit("B", datetime(2027, 1, 8, 16, 0), anchor="finish",
                                 constraint="CS_MEOA"))
    assert after["B"].early_finish == datetime(2027, 1, 8, 16, 0)


def test_mandatory_finish_pins_the_finish():
    _, after = run(chain(), Edit("B", datetime(2027, 1, 12, 16, 0), anchor="finish",
                                 constraint="CS_MANDFIN"))
    assert after["B"].early_finish == after["B"].late_finish == datetime(2027, 1, 12, 16, 0)


def test_as_late_as_possible_takes_no_date_and_slides_into_its_float():
    prog = programme(
        [activity("A", duration=8), activity("LONG", duration=40), activity("END", 0, "TT_FinMile")],
        [link("A", "END"), link("LONG", "END")],
    )
    result, after = run(prog, Edit("A", constraint="CS_ALAP"))
    assert result.programme.activities["A"].cstr_type == "CS_ALAP"
    assert result.programme.activities["A"].cstr_date is None
    assert after["A"].early_finish == after["LONG"].early_finish


def test_setting_a_constraint_reports_the_one_it_replaced():
    prog = programme([activity("A", duration=8, cstr_type="CS_MSOA", cstr_date=WED)])
    result, _ = run(prog, Edit("A", NEXT_MON, constraint="CS_MSO"))
    assert [(r.task_code, r.constraint, r.date) for r in result.replaced] == [
        ("A", "CS_MSOA", WED)
    ]


def test_replacing_as_late_as_possible_is_reported_too():
    prog = programme([activity("A", duration=8, cstr_type="CS_ALAP")])
    result, _ = run(prog, Edit("A", NEXT_MON, constraint="CS_MSOA"))
    assert [(r.constraint, r.date) for r in result.replaced] == [("CS_ALAP", None)]


# -- the data date wins ---------------------------------------------------


@pytest.mark.parametrize("kind", ["CS_MSO", "CS_MANDSTART", "CS_MSOA"])
def test_no_start_constraint_puts_work_before_the_data_date(kind):
    _, after = run(chain(), Edit("A", BEFORE_DATA_DATE, constraint=kind))
    assert after["A"].early_start == MON


@pytest.mark.parametrize("kind", ["CS_MEO", "CS_MANDFIN"])
def test_no_finish_constraint_puts_work_before_the_data_date(kind):
    _, after = run(chain(), Edit("A", datetime(2026, 12, 29, 16, 0), anchor="finish",
                                 constraint=kind))
    assert after["A"].early_start == MON
    assert after["A"].early_finish == datetime(2027, 1, 5, 16, 0)


def test_a_mandatory_date_before_the_data_date_shows_as_negative_float():
    _, after = run(chain(), Edit("A", BEFORE_DATA_DATE, constraint="CS_MANDSTART"))
    assert after["A"].total_float < 0


def test_a_constraint_in_the_past_does_not_count_as_logic_driving_it():
    _, after = run(chain(), Edit("A", BEFORE_DATA_DATE, constraint="CS_MANDSTART"))
    assert after.driving["A"] == set()


# -- what is refused -----------------------------------------------------


def test_every_p6_primary_constraint_is_accepted():
    assert set(CONSTRAINTS) == {
        "CS_MSO", "CS_MSOA", "CS_MSOB", "CS_MANDSTART",
        "CS_MEO", "CS_MEOA", "CS_MEOB", "CS_MANDFIN", "CS_ALAP",
    }


def test_a_dated_constraint_needs_a_date():
    with pytest.raises(ValueError, match="needs a date"):
        apply_edit(chain(), Edit("A", constraint="CS_MSO"))


def test_as_late_as_possible_refuses_a_date():
    with pytest.raises(ValueError, match="takes no date"):
        apply_edit(chain(), Edit("A", WED, constraint="CS_ALAP"))


def test_a_finish_constraint_on_a_start_is_refused():
    with pytest.raises(ValueError, match="not a start constraint"):
        apply_edit(chain(), Edit("A", WED, constraint="CS_MEOA"))


def test_an_unknown_constraint_is_refused():
    with pytest.raises(ValueError, match="not a P6 constraint"):
        apply_edit(chain(), Edit("A", WED, constraint="CS_BOGUS"))


# -- the API -------------------------------------------------------------


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from app.api.store import store
    from app.main import app

    store.clear()
    yield TestClient(app)
    store.clear()


def test_the_api_says_where_an_unconstrained_move_went_and_why(client, minimal_xer):
    body = client.post(
        "/api/programmes", files={"file": ("p.xer", minimal_xer, "application/octet-stream")}
    ).json()
    # The milestone is driven by Foundations; asking for a later date with no
    # constraint puts it straight back.
    m = next(a for a in body["activities"] if a["task_code"] == "SYN-130")
    diff = client.post(
        f"/api/programmes/{body['id']}/changes",
        json={"edits": [{"task_id": m["task_id"], "to": "2027-03-01T00:00:00"}]},
    ).json()
    assert diff["moved_count"] == 0
    [pulled] = diff["pulled_back"]
    assert pulled["task_code"] == "SYN-130"
    assert pulled["scheduled"] == m["early_start"]
    assert pulled["held_by"] == ["SYN-120"]


def test_the_api_names_a_replaced_constraint_in_words(client, minimal_xer):
    body = client.post(
        "/api/programmes", files={"file": ("p.xer", minimal_xer, "application/octet-stream")}
    ).json()
    f = next(a for a in body["activities"] if a["task_code"] == "SYN-120")
    diff = client.post(
        f"/api/programmes/{body['id']}/changes",
        json={"edits": [{"task_id": f["task_id"], "to": "2027-01-18T00:00:00",
                         "constraint": "CS_MSO"}]},
    ).json()
    assert diff["replaced_constraints"] == ["SYN-120: Start On or After 2027-01-11 08:00"]


# -- taking a constraint off ---------------------------------------------


def test_taking_a_constraint_off_lets_the_logic_have_it():
    prog = programme(
        [activity("A", duration=16), activity("B", duration=8, cstr_type="CS_MSOA",
                                               cstr_date=NEXT_MON)],
        [link("A", "B")],
    )
    assert schedule(prog)["B"].early_start == NEXT_MON
    result, after = run(prog, Edit("B", constraint="CS_NONE"))
    assert result.programme.activities["B"].cstr_type is None
    assert result.programme.activities["B"].cstr_date is None
    assert after["B"].early_start == WED
    assert [(r.constraint, r.date) for r in result.replaced] == [("CS_MSOA", NEXT_MON)]


def test_taking_a_constraint_off_takes_no_date():
    with pytest.raises(ValueError, match="takes no date"):
        apply_edit(chain(), Edit("A", WED, constraint="CS_NONE"))


# -- the secondary constraint --------------------------------------------

FRI_PM = datetime(2027, 1, 8, 16, 0)


def test_a_secondary_finish_on_or_before_caps_the_late_finish():
    prog = programme([activity("A", duration=16), activity("LONG", duration=80)])
    result, after = run(
        prog,
        # A finish picked as Tuesday arrives as the midnight that ends it,
        # which is how the browser sends a finish day.
        Edit("A", MON, constraint="CS_MSOA", constraint2="CS_MEOB", to2=datetime(2027, 1, 6)),
    )
    a = result.programme.activities["A"]
    assert (a.cstr_type, a.cstr_type2) == ("CS_MSOA", "CS_MEOB")
    # And snaps back to the end of that working day.
    assert a.cstr_date2 == datetime(2027, 1, 5, 16, 0)
    assert after["A"].late_finish == datetime(2027, 1, 5, 16, 0)
    assert after["A"].total_float == 0


def test_a_secondary_can_be_set_on_its_own_beside_the_existing_primary():
    prog = programme([activity("A", duration=16, cstr_type="CS_MSOA", cstr_date=MON)])
    result, _ = run(prog, Edit("A", constraint2="CS_MEOB", to2=FRI_PM))
    a = result.programme.activities["A"]
    assert (a.cstr_type, a.cstr_date, a.cstr_type2, a.cstr_date2) == (
        "CS_MSOA", MON, "CS_MEOB", FRI_PM
    )


def test_a_secondary_can_be_taken_off_and_that_is_reported():
    prog = programme([
        activity("A", duration=16, cstr_type="CS_MSOA", cstr_date=MON,
                 cstr_type2="CS_MEOB", cstr_date2=FRI_PM)
    ])
    result, _ = run(prog, Edit("A", constraint2="CS_NONE"))
    assert result.programme.activities["A"].cstr_type2 is None
    assert [(r.constraint, r.secondary) for r in result.replaced] == [("CS_MEOB", True)]


def test_a_primary_that_cannot_have_a_secondary_takes_it_off():
    prog = programme([
        activity("A", duration=16, cstr_type="CS_MSOA", cstr_date=MON,
                 cstr_type2="CS_MEOB", cstr_date2=FRI_PM)
    ])
    result, _ = run(prog, Edit("A", WED, constraint="CS_MANDSTART"))
    assert result.programme.activities["A"].cstr_type2 is None
    assert ("CS_MEOB", True) in [(r.constraint, r.secondary) for r in result.replaced]


def test_an_edit_that_leaves_the_constraints_alone_keeps_the_secondary():
    prog = programme([
        activity("A", duration=16, cstr_type="CS_MSO", cstr_date=MON,
                 cstr_type2="CS_MEOB", cstr_date2=FRI_PM)
    ])
    result, _ = run(prog, Edit("A", duration_hours=8.0))
    assert result.programme.activities["A"].cstr_type2 == "CS_MEOB"


@pytest.mark.parametrize(
    "primary,secondary",
    [("CS_MSOA", "CS_MEOA"), ("CS_MSOB", "CS_MEOB"), ("CS_MSO", "CS_MEOB"), ("CS_ALAP", "CS_MSOB")],
)
def test_a_secondary_must_be_the_other_limit_of_a_window(primary, secondary):
    edit = Edit(
        "A",
        None if primary == "CS_ALAP" else MON,
        constraint=primary,
        constraint2=secondary,
        to2=FRI_PM,
    )
    with pytest.raises(ValueError, match="cannot sit beside"):
        apply_edit(chain(), edit)


def test_a_secondary_needs_a_primary():
    with pytest.raises(ValueError, match="no primary constraint"):
        apply_edit(chain(), Edit("A", constraint2="CS_MEOB", to2=FRI_PM))


def test_a_secondary_needs_a_date():
    with pytest.raises(ValueError, match="needs a date"):
        apply_edit(chain(), Edit("A", MON, constraint="CS_MSOA", constraint2="CS_MEOB"))


def test_mandatory_is_never_a_secondary():
    with pytest.raises(ValueError, match="cannot be a secondary"):
        apply_edit(chain(), Edit("A", MON, constraint="CS_MSOA", constraint2="CS_MANDFIN", to2=FRI_PM))
