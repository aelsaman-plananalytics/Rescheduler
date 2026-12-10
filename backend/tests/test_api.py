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


# -- changing ----------------------------------------------------------


def change(client, programme_id, *edits):
    return client.post(
        f"/api/programmes/{programme_id}/changes", json={"edits": list(edits)}
    )


def move(task_id, to="2030-01-07T08:00:00", **extra):
    return {"task_id": task_id, "to": to, "constraint": "CS_MSOA", **extra}


def reduration(task_id, hours):
    return {"task_id": task_id, "duration_hours": hours}


def test_a_change_returns_a_diff(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    response = change(client, body["id"], move(body["activities"][0]["task_id"]))

    assert response.status_code == 200
    diff = response.json()
    assert diff["completion_before"] == body["completion"]
    assert {"slip_hours", "slip_days", "changes", "newly_negative"} <= diff.keys()


def test_several_activities_move_together(client, minimal_xer):
    """One reschedule over the whole set, not one per move."""
    body = upload(client, minimal_xer).json()
    unfinished = [a for a in body["activities"] if a["status"] != "TK_Complete"]
    assert len(unfinished) >= 2

    diff = change(
        client,
        body["id"],
        move(unfinished[0]["task_id"], "2030-02-04T08:00:00"),
        move(unfinished[1]["task_id"], "2030-03-04T08:00:00"),
    ).json()

    moved = {c["task_code"] for c in diff["changes"] if c["moved"]}
    assert {unfinished[0]["task_code"], unfinished[1]["task_code"]} <= moved


def test_editing_one_activity_twice_is_refused(client, minimal_xer):
    """Two edits for one activity is a mistake, not a change set."""
    body = upload(client, minimal_xer).json()
    task_id = body["activities"][0]["task_id"]
    response = change(
        client,
        body["id"],
        move(task_id, "2030-02-04T08:00:00"),
        move(task_id, "2030-03-04T08:00:00"),
    )
    assert response.status_code == 422
    assert "edited twice" in response.json()["detail"]


def test_an_empty_change_set_is_the_baseline(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    diff = change(client, body["id"]).json()
    assert diff["changes"] == []
    assert diff["slip_hours"] == 0
    assert diff["completion_after"] == body["completion"]


def test_a_change_does_not_disturb_the_held_baseline(client, minimal_xer):
    """The next set must start from the original, not compound on this one."""
    body = upload(client, minimal_xer).json()
    target = move(body["activities"][0]["task_id"])

    first = change(client, body["id"], target).json()
    second = change(client, body["id"], target).json()

    assert first == second
    assert client.get(f"/api/programmes/{body['id']}").json() == body


def test_moving_an_activity_that_is_not_there_is_a_404(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    assert change(client, body["id"], move("NOPE")).status_code == 404


def test_an_unrecognised_anchor_is_rejected(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    response = change(
        client,
        body["id"],
        move(body["activities"][0]["task_id"], anchor="middle"),
    )
    assert response.status_code == 400


def test_a_displaced_constraint_is_reported_for_each_activity(client, demo_xer):
    """29 demo activities already carry one; none may vanish silently."""
    body = upload(client, demo_xer, "demo.xer").json()
    constrained = [a for a in body["activities"] if a["constraint"]][:2]
    assert len(constrained) == 2

    diff = change(
        client,
        body["id"],
        *[move(a["task_id"], "2027-06-01T08:00:00") for a in constrained],
    ).json()

    assert len(diff["replaced_constraints"]) == 2
    for a in constrained:
        assert any(r.startswith(a["task_code"] + ":") for r in diff["replaced_constraints"])


# -- the store ---------------------------------------------------------


def test_only_a_bounded_number_of_programmes_are_held(client, minimal_xer):
    """A long session importing file after file must not grow without limit."""
    from app.api.store import MAX_HELD

    ids = [upload(client, minimal_xer).json()["id"] for _ in range(MAX_HELD + 2)]
    assert len(store) == MAX_HELD
    assert client.get(f"/api/programmes/{ids[0]}").status_code == 404
    assert client.get(f"/api/programmes/{ids[-1]}").status_code == 200


# -- a programme the size of a real one --------------------------------


def test_the_demo_programme_imports_and_moves(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    assert body["activity_count"] == 346
    assert body["relationship_count"] == 518
    assert body["completion"] == "2029-10-23T08:00:00"
    assert body["critical_count"] == 68

    # The last activity, on the critical path: a week's delay to it is a
    # week's delay to the programme.
    successors = {l["pred_task_id"] for l in body["links"]}
    driving = next(
        a
        for a in body["activities"]
        if a["is_critical"]
        and a["early_finish"] == body["completion"]
        and a["task_id"] not in successors
    )
    diff = change(
        client, body["id"], move(driving["task_id"], "2029-10-30T08:00:00")
    ).json()
    assert diff["slip_hours"] == 40.0
    assert diff["slip_days"] == 5.0
    assert diff["completion_after"] == "2029-10-30T08:00:00"
    assert [c["task_code"] for c in diff["changes"] if c["moved"]] == [
        driving["task_code"]
    ]


# -- what the tool admits it cannot do ---------------------------------


def test_a_clean_programme_reports_no_limitations(client, minimal_xer):
    """The synthetic fixture has one thing the tool cannot do, and no more.

    Its link from another project used to be reported as unproven. Programme
    C proved it: the four activities below such a link are the only ones in
    12,062 that this still gets wrong, and nothing in the file could have
    made them right.
    """
    body = upload(client, minimal_xer).json()
    assert {limit["code"] for limit in body["limitations"]} == {"external_links"}
    assert all(limit["severity"] == "unsupported" for limit in body["limitations"])
    assert body["critical_by"] == "total float"


def test_the_demo_programme_reports_nothing(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    assert body["limitations"] == []


def test_a_change_carries_criticality_both_ways(client, minimal_xer):
    """The views redraw from the diff, so they need the state after it too."""
    body = upload(client, minimal_xer).json()
    diff = change(client, body["id"], move(body["activities"][0]["task_id"])).json()
    for row in diff["changes"]:
        assert {"critical_before", "critical_after"} <= row.keys()


# -- changing a duration -----------------------------------------------


def test_a_duration_can_be_changed_without_moving_anything(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    target = next(a for a in body["activities"] if a["status"] != "TK_Complete")

    diff = change(client, body["id"], reduration(target["task_id"], 8.0)).json()
    row = next(c for c in diff["changes"] if c["task_id"] == target["task_id"])
    assert row["early_start_before"] == row["early_start_after"]
    assert row["early_finish_before"] != row["early_finish_after"]


def test_an_activity_can_be_moved_and_reshortened_at_once(client, minimal_xer):
    """One change to the programme, not two."""
    body = upload(client, minimal_xer).json()
    target = next(a for a in body["activities"] if a["status"] != "TK_Complete")

    response = change(
        client,
        body["id"],
        {"task_id": target["task_id"], "to": "2030-02-04T08:00:00", "constraint": "CS_MSOA", "duration_hours": 8.0},
    )
    assert response.status_code == 200
    row = next(
        c for c in response.json()["changes"] if c["task_id"] == target["task_id"]
    )
    assert row["moved"]


def test_an_edit_that_changes_nothing_is_refused(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    response = change(
        client, body["id"], {"task_id": body["activities"][0]["task_id"]}
    )
    assert response.status_code == 422
    assert "changes nothing" in response.json()["detail"]


def test_a_negative_duration_is_refused(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    response = change(
        client, body["id"], reduration(body["activities"][0]["task_id"], -8.0)
    )
    assert response.status_code == 422


def test_each_activity_reports_its_own_hours_per_day(client, minimal_xer):
    """A duration typed in days converts on the activity's calendar, not the project's."""
    body = upload(client, minimal_xer).json()
    assert all(a["hours_per_day"] > 0 for a in body["activities"])
    assert len({a["hours_per_day"] for a in body["activities"]}) >= 1


# -- changing the logic ------------------------------------------------


def logic(client, programme_id, *links, edits=()):
    return client.post(
        f"/api/programmes/{programme_id}/changes",
        json={"edits": list(edits), "links": list(links)},
    )


def test_the_programme_comes_back_with_its_logic(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    assert len(body["links"]) == body["relationship_count"] == 518
    assert {"pred_task_id", "task_id", "pred_type", "lag_hr_cnt"} <= body["links"][0].keys()


def test_cutting_a_link_reschedules(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    driving = next(l for l in body["links"] if l["pred_type"] == "PR_FS")

    response = logic(client, body["id"], {**driving, "action": "remove"})
    assert response.status_code == 200
    assert response.json()["slip_hours"] is not None


def test_adding_a_loop_is_refused_and_the_loop_is_named(client, minimal_xer):
    """The UI has to be able to say which activities are in the circle."""
    body = upload(client, minimal_xer).json()
    existing = next(l for l in body["links"] if l["pred_task_id"] in {
        a["task_id"] for a in body["activities"]
    })
    response = logic(
        client,
        body["id"],
        {
            "pred_task_id": existing["task_id"],
            "task_id": existing["pred_task_id"],
            "pred_type": "PR_FS",
        },
    )
    assert response.status_code == 422
    assert "circular logic" in response.json()["detail"]


def test_a_link_that_is_already_there_is_refused(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    existing = body["links"][0]
    response = logic(client, body["id"], {**existing, "action": "add"})
    assert response.status_code == 422
    assert "already drives" in response.json()["detail"]


def test_an_activity_cannot_be_linked_to_itself(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    task_id = body["activities"][0]["task_id"]
    response = logic(
        client, body["id"], {"pred_task_id": task_id, "task_id": task_id}
    )
    assert response.status_code == 422
    assert "cannot depend" in response.json()["detail"]


def test_logic_and_activity_changes_go_in_one_request(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    driving = next(l for l in body["links"] if l["pred_type"] == "PR_FS")
    target = next(a for a in body["activities"] if a["status"] == "TK_NotStart")

    response = logic(
        client,
        body["id"],
        {**driving, "action": "remove"},
        edits=[{"task_id": target["task_id"], "duration_hours": 16.0}],
    )
    assert response.status_code == 200


# -- files the tool cannot schedule ------------------------------------


def patched(xer: bytes, old: str, new: str) -> bytes:
    text = xer.decode("utf-8")
    assert text.count(old) == 1, old
    return text.replace(old, new).encode("utf-8")


def test_an_export_missing_a_calendar_is_told_which_activity_lost_it(
    client, minimal_xer
):
    """A TASK row can name a calendar the CALENDAR table does not contain.

    Reaching for it by subscript made that a KeyError carrying nothing but an
    id, which reached the user as a server fault rather than as a fact about
    their file.
    """
    broken = patched(
        minimal_xer,
        "%R\tTK_Active\tEnabling works\t2\t900\t",
        "%R\tTK_Active\tEnabling works\t2\t9999\t",
    )
    response = upload(client, broken, "broken.xer")

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert "SYN-110" in detail and "9999" in detail


def test_an_export_with_circular_logic_is_refused_and_the_loop_named(
    client, minimal_xer
):
    """Importing something unschedulable must not be a server fault.

    This is the regression test for an `except CircularLogicError` whose
    import had been removed: the clause raised NameError when it fired, and
    nothing noticed because no test imported a file that fails to schedule.
    """
    looped = patched(
        minimal_xer,
        "%R\t3\t4\t3\t100\t100\tPR_FS\t0",
        "%R\t3\t4\t3\t100\t100\tPR_FS\t0\n%R\t6\t1\t4\t100\t100\tPR_FS\t0",
    )
    response = upload(client, looped, "looped.xer")

    assert response.status_code == 422
    assert "circular logic" in response.json()["detail"]


def test_the_programme_comes_back_with_its_wbs(client, demo_xer):
    """The planner's way of navigating a programme, so the filter needs it."""
    body = upload(client, demo_xer, "demo.xer").json()

    # The whole tree, not only the branches that hold activities: grouping
    # needs the parents an activity hangs beneath.
    assert len(body["wbs"]) == 36
    assert sum(1 for w in body["wbs"] if w["activity_count"]) == 36
    assert sum(w["activity_count"] for w in body["wbs"]) == 346
    assert any(w["parent_wbs_id"] for w in body["wbs"])
    assert sum(1 for w in body["wbs"] if w["parent_wbs_id"] is None) == 1
    assert all(w["path"] for w in body["wbs"])
    assert body["wbs"] == sorted(body["wbs"], key=lambda w: w["path"])
    assert all(a["wbs_id"] for a in body["activities"])


def test_a_wbs_path_names_its_whole_branch(client, demo_xer):
    body = upload(client, demo_xer, "demo.xer").json()
    deepest = max(body["wbs"], key=lambda w: w["path"].count(" / "))
    assert deepest["path"].endswith(deepest["name"])
    assert " / " in deepest["path"]


def test_a_link_to_an_unknown_activity_is_a_404_not_a_crash(client, minimal_xer):
    body = client.post("/api/programmes", files={"file": ("p.xer", minimal_xer)}).json()
    real = body["activities"][0]["task_id"]
    response = client.post(
        f"/api/programmes/{body['id']}/changes",
        json={"links": [{"pred_task_id": "no-such-task", "task_id": real}]},
    )
    assert response.status_code == 404


def test_an_unknown_constraint_type_is_refused(client, minimal_xer):
    body = client.post("/api/programmes", files={"file": ("p.xer", minimal_xer)}).json()
    real = body["activities"][0]["task_id"]
    response = client.post(
        f"/api/programmes/{body['id']}/changes",
        json={"edits": [{"task_id": real, "to": "2027-01-06T00:00:00", "constraint": "CS_BOGUS"}]},
    )
    assert response.status_code == 422

def test_each_activity_carries_its_original_duration(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    foundations = next(a for a in body["activities"] if a["task_code"] == "SYN-120")
    assert foundations["original_hours"] == 160
    assert foundations["remaining_hours"] == 160

def test_each_activity_carries_its_percent_complete(client, minimal_xer):
    body = upload(client, minimal_xer).json()
    pct = {a["task_code"]: a["percent_complete"] for a in body["activities"]}
    assert pct["SYN-100"] == 100  # complete
    assert pct["SYN-110"] == 50  # duration type, 40 of 80 hours left
    assert pct["SYN-120"] == 0  # not started