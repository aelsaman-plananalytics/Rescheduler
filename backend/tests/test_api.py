"""The HTTP layer: import a programme, move an activity, read the diff."""

import pytest
from fastapi.testclient import TestClient

from app.api.store import store
from app.main import app


@pytest.fixture(autouse=True)
def empty_store():
    store.clear()
    yield
    store.clear()


@pytest.fixture
def client():
    return TestClient(app)


def upload(client, content: bytes, name: str = "sample.xer"):
    return client.post(
        "/api/programmes", files={"file": (name, content, "application/octet-stream")}
    )


# -- importing ---------------------------------------------------------


def test_importing_returns_the_baseline_schedule(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    assert body["activity_count"] == len(body["activities"])
    assert body["data_date"] is not None
    assert body["completion"] is not None
    assert body["id"]

    row = body["activities"][0]
    assert {"task_code", "early_start", "total_float", "is_critical"} <= row.keys()


def test_activities_come_back_in_task_code_order(client, minimal_xer):
    codes = [a["task_code"] for a in upload(client, minimal_xer).json()["activities"]]
    assert codes == sorted(codes)


def test_an_empty_file_is_rejected(client):
    response = upload(client, b"")
    assert response.status_code == 400
    assert "empty" in response.json()["detail"]


def test_something_that_is_not_an_xer_is_rejected(client):
    response = upload(client, b"this is a text file, not a programme\n")
    assert response.status_code == 400
    assert "XER" in response.json()["detail"]


def test_an_imported_programme_can_be_fetched_again(client, minimal_xer):
    programme_id = upload(client, minimal_xer).json()["id"]
    again = client.get(f"/api/programmes/{programme_id}")
    assert again.status_code == 200
    assert again.json()["id"] == programme_id


def test_an_unknown_programme_is_a_clear_404(client):
    response = client.get("/api/programmes/does-not-exist")
    assert response.status_code == 404
    assert "import the file again" in response.json()["detail"]


# -- moving ------------------------------------------------------------


def test_moving_an_activity_returns_a_diff(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    target = body["activities"][0]
    later = "2030-01-07T08:00:00"

    response = client.post(
        f"/api/programmes/{body['id']}/move",
        json={"task_id": target["task_id"], "to": later},
    )
    assert response.status_code == 200
    diff = response.json()
    assert diff["completion_before"] == body["completion"]
    assert {"slip_hours", "slip_days", "changes", "newly_negative"} <= diff.keys()


def test_a_move_does_not_disturb_the_held_baseline(client, minimal_xer):
    """A second move must start from the original, not compound on the first."""
    body = upload(client, minimal_xer).json()
    target = body["activities"][0]["task_id"]

    first = client.post(
        f"/api/programmes/{body['id']}/move",
        json={"task_id": target, "to": "2030-01-07T08:00:00"},
    ).json()
    second = client.post(
        f"/api/programmes/{body['id']}/move",
        json={"task_id": target, "to": "2030-01-07T08:00:00"},
    ).json()

    assert first == second
    assert client.get(f"/api/programmes/{body['id']}").json() == body


def test_moving_an_activity_that_is_not_there_is_a_404(client, minimal_xer):
    programme_id = upload(client, minimal_xer).json()["id"]
    response = client.post(
        f"/api/programmes/{programme_id}/move",
        json={"task_id": "NOPE", "to": "2030-01-07T08:00:00"},
    )
    assert response.status_code == 404


def test_an_unrecognised_anchor_is_rejected(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    response = client.post(
        f"/api/programmes/{body['id']}/move",
        json={
            "task_id": body["activities"][0]["task_id"],
            "to": "2030-01-07T08:00:00",
            "anchor": "middle",
        },
    )
    assert response.status_code == 400


# -- the store ---------------------------------------------------------


def test_only_a_bounded_number_of_programmes_are_held(client, minimal_xer):
    """A long session importing file after file must not grow without limit."""
    from app.api.store import MAX_HELD

    ids = [upload(client, minimal_xer).json()["id"] for _ in range(MAX_HELD + 2)]
    assert len(store) == MAX_HELD
    assert client.get(f"/api/programmes/{ids[0]}").status_code == 404
    assert client.get(f"/api/programmes/{ids[-1]}").status_code == 200


# -- the real programme ------------------------------------------------


def test_the_real_programme_imports_and_moves(client, programme_a_xer):
    body = upload(client, programme_a_xer, "programme-a.xer").json()
    assert body["activity_count"] == 432
    assert body["relationship_count"] == 569
    assert body["completion"] == "2027-11-19T16:00:00"
    assert body["critical_count"] == 2

    critical = next(a for a in body["activities"] if a["task_code"] == "PA-3530")
    response = client.post(
        f"/api/programmes/{body['id']}/move",
        json={"task_id": critical["task_id"], "to": "2027-11-22T08:00:00"},
    )
    diff = response.json()
    assert diff["slip_hours"] == 40.0
    assert diff["slip_days"] == 5.0
    assert diff["completion_after"] == "2027-11-26T16:00:00"
    assert [c["task_code"] for c in diff["changes"] if c["moved"]] == ["PA-3530"]


# -- what the tool admits it cannot do ---------------------------------


def test_a_clean_programme_reports_no_limitations(client, minimal_xer):
    """The synthetic fixture has two unproven features, neither unsupported."""
    body = upload(client, minimal_xer).json()
    assert {limit["code"] for limit in body["limitations"]} == {
        "multiple_calendars",
        "external_links",
    }
    assert all(limit["severity"] == "unverified" for limit in body["limitations"])
    assert body["critical_by"] == "total float"


def test_the_real_programme_reports_nothing(client, programme_a_xer):
    body = upload(client, programme_a_xer, "programme-a.xer").json()
    assert body["limitations"] == []


def test_a_change_carries_criticality_both_ways(client, minimal_xer):
    """The views redraw from the diff, so they need the state after it too."""
    body = upload(client, minimal_xer).json()
    diff = client.post(
        f"/api/programmes/{body['id']}/move",
        json={"task_id": body["activities"][0]["task_id"], "to": "2030-01-07T08:00:00"},
    ).json()
    for change in diff["changes"]:
        assert {"critical_before", "critical_after"} <= change.keys()
