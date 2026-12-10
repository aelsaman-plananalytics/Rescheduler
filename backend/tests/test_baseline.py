"""Measuring a programme against an imported P6 baseline.

A baseline is read as P6 stored it, not rescheduled, and its activities are
matched to the programme's by Activity ID.
"""

import pytest
from fastapi.testclient import TestClient

from app.api.store import store
from app.engine.baseline import (
    BaselineDates,
    ProjectBaseline,
    compare,
    current_dates,
    read_baseline,
)
from app.engine.scheduler import schedule
from app.main import app
from app.parsing import parse_programme


@pytest.fixture(autouse=True)
def empty_store():
    store.clear()
    yield
    store.clear()


@pytest.fixture
def client():
    return TestClient(app)


def post(client, url, content, name="file.xer"):
    return client.post(url, files={"file": (name, content, "application/octet-stream")})


def imported(client, content):
    return post(client, "/api/programmes", content).json()


def planned_a_week_earlier(xer: bytes) -> bytes:
    """SYN-120 as it was planned before it slipped a working week."""
    return xer.replace(
        b"2027-01-11 08:00|2027-01-29 16:00|2027-01-11 08:00|2027-01-29 16:00".replace(b"|", b"\t"),
        b"2027-01-04 08:00|2027-01-22 16:00|2027-01-04 08:00|2027-01-22 16:00".replace(b"|", b"\t"),
        1,
    )


def by_code(body, code):
    return next(a for a in body["activities"] if a["task_code"] == code)


def variance_of(baseline, programme, code):
    task_id = by_code(programme, code)["task_id"]
    return next(v for v in baseline["activities"] if v["key"] == task_id)


# -- the engine ----------------------------------------------------------


def as_planned(programme, computed) -> ProjectBaseline:
    """The engine's own schedule, frozen as a baseline."""
    dates = {}
    for a in programme.activities.values():
        start, finish = current_dates(a, computed)
        dates[a.task_code] = BaselineDates(start, finish)
    return ProjectBaseline(name="as planned", data_date=programme.data_date, dates=dates)


def test_a_programme_measured_against_itself_has_no_variance(minimal_xer):
    programme = parse_programme(minimal_xer)
    computed = schedule(programme)
    result = compare(programme, computed, as_planned(programme, computed))

    assert len(result.activities) == len(programme.activities)
    assert result.added == [] and result.deleted == []
    assert all(v.start_variance_hours == 0 for v in result.activities)
    assert all(v.finish_variance_hours == 0 for v in result.activities)
    assert all(v.finish_variance_hours == 0 for v in result.wbs)
    assert result.completion_variance_hours == 0


def test_a_programme_against_itself_has_no_variance(demo_xer):
    """Its stored dates are the schedule's own, so nothing has moved."""
    programme = parse_programme(demo_xer)
    result = compare(programme, schedule(programme), read_baseline(programme, "self"))
    assert result.added == [] and result.deleted == []
    off = [v for v in result.activities if v.finish_variance_hours not in (0, None)]
    assert off == []


def test_work_in_progress_is_measured_from_its_actual_start(minimal_xer):
    """The schedule's early start for SYN-110 is where the remaining work picks
    up; P6's Start, which variance is measured from, is when it began."""
    programme = parse_programme(minimal_xer)
    start, _ = current_dates(programme.activities["2"], schedule(programme))
    assert start.isoformat() == "2026-12-29T08:00:00"


def test_actual_dates_are_the_baseline_where_work_has_started(minimal_xer):
    planned = read_baseline(parse_programme(minimal_xer), "bl").dates
    # SYN-110 started on 29 December; its stored early start is the data date.
    assert planned["SYN-110"].start.isoformat() == "2026-12-29T08:00:00"


def against(xer: bytes, baseline_xer: bytes):
    current = parse_programme(xer)
    return compare(current, schedule(current), read_baseline(parse_programme(baseline_xer), "bl"))


def test_late_against_the_baseline_is_negative(minimal_xer):
    """Planned a working week earlier, so a week further behind than before."""
    on_file = {v.key: v for v in against(minimal_xer, minimal_xer).activities}["3"]
    earlier = {v.key: v for v in against(minimal_xer, planned_a_week_earlier(minimal_xer)).activities}["3"]

    assert earlier.bl_finish.isoformat() == "2027-01-22T16:00:00"
    assert earlier.finish_variance_hours == on_file.finish_variance_hours - 40
    assert earlier.start_variance_hours == on_file.start_variance_hours - 40
    assert earlier.finish_variance_hours < 0


def test_a_wbs_node_rolls_up_everything_beneath_it(minimal_xer):
    result = against(minimal_xer, planned_a_week_earlier(minimal_xer))
    wbs = {v.key: v for v in result.wbs}

    # ENA holds SYN-100 to SYN-120, so its planned finish is SYN-120's.
    assert wbs["11"].bl_finish.isoformat() == "2027-01-22T16:00:00"
    # The root holds ENA and SYN-130 as well, which was planned for 12 February.
    assert wbs["10"].bl_start.isoformat() == "2026-12-28T08:00:00"
    assert wbs["10"].bl_finish.isoformat() == "2027-02-12T16:00:00"
    assert wbs["11"].finish_variance_hours < 0


def test_activities_are_matched_by_activity_id_not_task_id(minimal_xer):
    """Re-exporting from another database changes every task_id."""
    renumbered = minimal_xer.replace(b"\tSYN-120\t", b"\tSYN-125\t")
    current = parse_programme(minimal_xer)
    result = compare(
        current, schedule(current), read_baseline(parse_programme(renumbered), "bl")
    )
    assert result.added == ["SYN-120"]
    assert result.deleted == ["SYN-125"]


# -- the API ---------------------------------------------------------------


def test_a_baseline_can_be_imported_against_a_programme(client, minimal_xer):
    programme = imported(client, minimal_xer)
    response = post(
        client,
        f"/api/programmes/{programme['id']}/baseline",
        planned_a_week_earlier(minimal_xer),
        "baseline.xer",
    )
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "baseline.xer"
    assert body["matched_count"] == 4
    assert body["added"] == [] and body["deleted"] == []
    assert variance_of(body, programme, "SYN-120")["bl_finish"] == "2027-01-22T16:00:00"
    assert {w["key"] for w in body["wbs"]} == {"10", "11"}


def test_a_file_from_another_project_is_refused(client, minimal_xer):
    programme = imported(client, minimal_xer)
    other = minimal_xer.replace(b"\tSYN-", b"\tOTHER-")
    response = post(client, f"/api/programmes/{programme['id']}/baseline", other)
    assert response.status_code == 422
    assert "Activity ID" in response.json()["detail"]


def test_a_reschedule_is_measured_against_the_baseline_too(client, minimal_xer):
    """Forty more hours of work finishes a week later against the same plan."""
    programme = imported(client, minimal_xer)
    before = post(client, f"/api/programmes/{programme['id']}/baseline", minimal_xer).json()
    syn120 = by_code(programme, "SYN-120")["task_id"]

    diff = client.post(
        f"/api/programmes/{programme['id']}/changes",
        json={"edits": [{"task_id": syn120, "duration_hours": 200.0}]},
    ).json()

    was = variance_of(before, programme, "SYN-120")["finish_variance_hours"]
    now = variance_of(diff["baseline"], programme, "SYN-120")["finish_variance_hours"]
    assert now == was - 40


def test_without_a_baseline_a_diff_carries_none(client, minimal_xer):
    programme = imported(client, minimal_xer)
    syn120 = by_code(programme, "SYN-120")["task_id"]
    diff = client.post(
        f"/api/programmes/{programme['id']}/changes",
        json={"edits": [{"task_id": syn120, "duration_hours": 200.0}]},
    ).json()
    assert diff["baseline"] is None


def test_a_baseline_can_be_removed(client, minimal_xer):
    programme = imported(client, minimal_xer)
    post(client, f"/api/programmes/{programme['id']}/baseline", minimal_xer)
    assert client.delete(f"/api/programmes/{programme['id']}/baseline").status_code == 204

    syn120 = by_code(programme, "SYN-120")["task_id"]
    diff = client.post(
        f"/api/programmes/{programme['id']}/changes",
        json={"edits": [{"task_id": syn120, "duration_hours": 200.0}]},
    ).json()
    assert diff["baseline"] is None


def test_a_baseline_for_a_programme_that_is_not_loaded_is_a_404(client, minimal_xer):
    response = post(client, "/api/programmes/nope/baseline", minimal_xer)
    assert response.status_code == 404