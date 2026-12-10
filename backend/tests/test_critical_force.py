"""Critical force: zero each activity on a driving path into a milestone and
measure how far the milestone comes in.

The synthetic five-day calendar runs Monday to Friday, 08:00 to 16:00, and the
data date is Monday 4 January 2027.
"""

import random
from dataclasses import replace
from datetime import datetime

import pytest

from app.engine.calendars import build_work_calendars
from app.engine.critical_force import _upstream, critical_force
from app.engine.edits import Edit, apply_edit
from app.engine.scheduler import schedule
from builders import activity, link, programme


def force(prog, milestone="M"):
    return critical_force(prog, schedule(prog), milestone)


def by_code(result):
    return {f.task_code: f for f in result.forces}


def milestone(code="M", **over):
    return replace(activity(code, 0, "TT_FinMile"), **over)


def test_the_driving_predecessor_brings_the_milestone_in():
    result = force(
        programme(
            [activity("LONG", duration=40), activity("SHORT", duration=16), milestone()],
            [link("LONG", "M"), link("SHORT", "M")],
        )
    )
    long = by_code(result)["LONG"]
    # Five days becomes nothing, but SHORT still takes two: three days come out.
    assert long.pull_hours == 24
    assert long.driving
    assert long.held_by == ["SHORT"]


def test_it_reaches_back_through_the_predecessors_of_the_predecessors():
    result = force(
        programme(
            [
                activity("FIRST", duration=24),
                activity("SECOND", duration=16),
                activity("THIRD", duration=8),
                milestone(),
            ],
            [link("FIRST", "SECOND"), link("SECOND", "THIRD"), link("THIRD", "M")],
        )
    )
    forces = by_code(result)
    assert forces["FIRST"].pull_hours == 24
    assert forces["SECOND"].pull_hours == 16
    assert forces["THIRD"].pull_hours == 8
    # Only THIRD drives the milestone directly.
    assert [f.task_code for f in result.forces if f.driving] == ["THIRD"]


def test_work_with_float_is_counted_not_tested():
    result = force(
        programme(
            [activity("LONG", duration=40), activity("SHORT", duration=16), milestone()],
            [link("LONG", "M"), link("SHORT", "M")],
        )
    )
    assert "SHORT" not in by_code(result)
    assert result.off_path == 1


def test_co_drivers_each_bring_it_in_by_nothing_and_name_each_other():
    """Both are the problem; neither alone is."""
    result = force(
        programme(
            [activity("A", duration=40), activity("B", duration=40), milestone()],
            [link("A", "M"), link("B", "M")],
        )
    )
    a, b = by_code(result)["A"], by_code(result)["B"]
    assert a.pull_hours == b.pull_hours == 0
    assert a.held_by == ["B"] and b.held_by == ["A"]


def special(prog):
    return {f.task_code: (f.case, f.meets_at) for f in force(prog).forces if f.case}


def test_parallel_chains_with_a_shared_root_point_to_it():
    """Cutting X moves both chains, so X is what the PM should be told about."""
    cases = special(
        programme(
            [activity("X", duration=24), activity("A", duration=40), activity("B", duration=40), milestone()],
            [link("X", "A"), link("X", "B"), link("A", "M"), link("B", "M")],
        )
    )
    assert cases == {"A": ("shared_root", ["X"]), "B": ("shared_root", ["X"])}


def test_a_meeting_point_with_nothing_to_cut_is_looked_past():
    """G is a milestone; W, behind it, is what can actually be cut."""
    cases = special(
        programme(
            [
                activity("W", duration=16),
                milestone("G"),
                activity("A", duration=40),
                activity("B", duration=40),
                milestone(),
            ],
            [link("W", "G"), link("G", "A"), link("G", "B"), link("A", "M"), link("B", "M")],
        )
    )
    assert cases["A"] == ("shared_root", ["W"])


def test_chains_that_meet_where_there_is_nothing_to_cut_are_said_to():
    """They meet at a gate held by its own date, with nothing behind it."""
    gate = milestone("GATE", task_type="TT_Mile", cstr_type="CS_MSOA", cstr_date=datetime(2027, 1, 11, 8, 0))
    cases = special(
        programme(
            [gate, activity("A", duration=40), activity("B", duration=40), milestone()],
            [link("GATE", "A"), link("GATE", "B"), link("A", "M"), link("B", "M")],
        )
    )
    assert cases["A"] == ("uncuttable_root", ["GATE"])


def test_chains_that_never_meet_are_separate():
    cases = special(
        programme(
            [activity("A", duration=40), activity("B", duration=40), milestone()],
            [link("A", "M"), link("B", "M")],
        )
    )
    assert cases == {"A": ("separate_chains", []), "B": ("separate_chains", [])}


def test_a_constraint_is_its_own_special_case():
    held = milestone(cstr_type="CS_MEOA", cstr_date=datetime(2027, 1, 8, 16, 0))
    cases = special(
        programme(
            [activity("A", duration=40), activity("B", duration=16), held],
            [link("A", "M"), link("B", "M")],
        )
    )
    assert cases["A"][0] == "constraint"


def test_finished_work_is_not_counted_as_having_float():
    done = activity("DONE", duration=8, status="TK_Complete",
                    act_start=datetime(2026, 12, 28, 8), act_end=datetime(2026, 12, 28, 16))
    result = force(
        programme(
            [done, activity("LONG", duration=40), activity("SHORT", duration=16), milestone()],
            [link("DONE", "M"), link("LONG", "M"), link("SHORT", "M")],
        )
    )
    assert result.off_path == 1


def test_a_milestone_held_by_its_constraint_has_nothing_upstream_to_test():
    held = milestone(cstr_type="CS_MEOA", cstr_date=datetime(2027, 1, 15, 16, 0))
    result = force(programme([activity("A", duration=40), held], [link("A", "M")]))
    assert result.held_by_constraint
    assert result.forces == []
    assert result.off_path == 1


def test_a_constraint_that_takes_over_once_the_logic_is_gone_is_reported():
    held = milestone(cstr_type="CS_MEOA", cstr_date=datetime(2027, 1, 6, 16, 0))
    result = force(programme([activity("A", duration=40), held], [link("A", "M")]))
    a = by_code(result)["A"]
    assert a.pull_hours == 16
    assert a.held_by_constraint


def test_results_are_ranked_by_pull():
    result = force(
        programme(
            [activity("BIG", duration=40), activity("SMALL", duration=8), milestone()],
            [link("SMALL", "BIG"), link("BIG", "M")],
        )
    )
    assert [f.task_code for f in result.forces] == ["BIG", "SMALL"]


def test_each_test_starts_from_the_original_programme():
    """Zeroing A must not still be in force when B is tested."""
    prog = programme(
        [activity("A", duration=40), activity("B", duration=40), milestone()],
        [link("A", "M"), link("B", "M")],
    )
    result = force(prog)
    assert by_code(result)["B"].pull_hours == 0
    assert prog.activities["A"].remain_drtn_hr_cnt == 40


def test_a_milestone_on_the_path_is_listed_but_not_tested():
    result = force(
        programme(
            [activity("WORK", duration=16), milestone("GATE"), milestone()],
            [link("WORK", "GATE"), link("GATE", "M")],
        )
    )
    forces = by_code(result)
    assert forces["GATE"].skipped == "the activity has no remaining duration"
    assert forces["WORK"].pull_hours == 16
    assert result.forces[0].task_code == "WORK"


def test_work_in_progress_has_only_its_remainder_taken_away():
    started = replace(
        activity("RUNNING", duration=40, status="TK_Active", act_start=datetime(2026, 12, 28, 8)),
        remain_drtn_hr_cnt=24.0,
    )
    result = force(programme([started, milestone()], [link("RUNNING", "M")]))
    assert by_code(result)["RUNNING"].pull_hours == 24


def test_only_an_unfinished_milestone_can_be_asked_about():
    prog = programme([activity("A"), activity("B")], [link("A", "B")])
    with pytest.raises(ValueError, match="not a milestone"):
        force(prog, "B")


def test_what_holds_it_afterwards_looks_past_the_zeroed_activity():
    """With no duration left, THIRD is still on the path - just as a moment.
    What sets that moment is SECOND, and that is what a PM needs to read."""
    result = force(
        programme(
            [activity("SECOND", duration=16), activity("THIRD", duration=8), milestone()],
            [link("SECOND", "THIRD"), link("THIRD", "M")],
        )
    )
    assert by_code(result)["THIRD"].held_by == ["SECOND"]


def test_the_milestone_finish_and_its_drivers_are_given():
    result = force(programme([activity("A", duration=40), milestone()], [link("A", "M")]))
    assert result.finish == datetime(2027, 1, 8, 16, 0)
    assert result.held_by == ["A"]


@pytest.mark.parametrize("seed", range(20))
def test_nothing_off_the_driving_paths_could_have_brought_it_in(seed):
    """Why only the driving paths are tested: zero every upstream activity on a
    random network, every link type and lag, and nothing off them ever pulls."""
    rng = random.Random(seed)
    n = rng.randint(15, 40)
    acts = [activity(f"A{i}", duration=rng.choice([0, 8, 16, 24, 40])) for i in range(n)]
    links = []
    for i in range(1, n):
        for j in set(rng.sample(range(max(0, i - 8), i), k=min(i, rng.randint(1, 3)))):
            kind = rng.choice(["PR_FS", "PR_FS", "PR_SS", "PR_FF", "PR_SF"])
            links.append(link(f"A{j}", f"A{i}", kind, lag=rng.choice([0, 0, 8, 16])))
    for i in rng.sample(range(n), k=4):
        links.append(link(f"A{i}", "M"))
    prog = programme(acts + [milestone()], links)
    base = schedule(prog)
    cal = next(iter(build_work_calendars(prog.calendars).values()))
    predecessors: dict[str, set[str]] = {}
    for r in prog.relationships:
        predecessors.setdefault(r.task_id, set()).add(r.pred_task_id)
    on_path = _upstream("M", base.driving)

    for task_id in _upstream("M", predecessors) - on_path:
        if not prog.activities[task_id].remain_drtn_hr_cnt:
            continue
        after = schedule(apply_edit(prog, Edit(task_id, duration_hours=0.0)).programme)
        assert cal.work_hours_between(after["M"].early_finish, base["M"].early_finish) <= 0


# -- the API ---------------------------------------------------------------


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from app.api.store import store
    from app.main import app

    store.clear()
    yield TestClient(app)
    store.clear()


def imported(client, xer):
    return client.post(
        "/api/programmes", files={"file": ("p.xer", xer, "application/octet-stream")}
    ).json()


def task_id(body, code):
    return next(a["task_id"] for a in body["activities"] if a["task_code"] == code)


def test_the_api_runs_it_against_a_milestone(client, minimal_xer):
    body = imported(client, minimal_xer)
    response = client.get(
        f"/api/programmes/{body['id']}/critical-force/{task_id(body, 'SYN-130')}"
    )
    assert response.status_code == 200
    result = response.json()
    assert result["milestone_code"] == "SYN-130"
    # Foundations drives the completion milestone and is the biggest pull.
    assert result["forces"][0]["task_code"] == "SYN-120"
    assert result["forces"][0]["pull_hours"] > 0
    assert isinstance(result["off_path"], int)


def test_the_api_refuses_an_activity_that_is_not_a_milestone(client, minimal_xer):
    body = imported(client, minimal_xer)
    response = client.get(
        f"/api/programmes/{body['id']}/critical-force/{task_id(body, 'SYN-120')}"
    )
    assert response.status_code == 422
    assert "not a milestone" in response.json()["detail"]


def test_the_api_404s_an_unknown_activity(client, minimal_xer):
    body = imported(client, minimal_xer)
    assert client.get(f"/api/programmes/{body['id']}/critical-force/nope").status_code == 404


# -- the fast path ---------------------------------------------------------


def _random_programme(seed: int, alap: bool = False):
    """A messy network: every link type, lags, constraints, progress, milestones."""
    rng = random.Random(seed)
    n = rng.randint(20, 60)
    acts = []
    for i in range(n):
        kind = rng.random()
        over = {}
        if kind < 0.1:
            over = dict(status="TK_Complete", act_start=datetime(2026, 12, 21, 8),
                        act_end=datetime(2026, 12, 23, 16))
        elif kind < 0.2:
            over = dict(status="TK_Active", act_start=datetime(2026, 12, 28, 8))
        elif kind < 0.35:
            over = dict(
                cstr_type=rng.choice(["CS_MSOA", "CS_MEOA", "CS_MSO", "CS_MEO", "CS_MEOB",
                                      "CS_MANDSTART", "CS_MANDFIN"]),
                cstr_date=datetime(2027, 1, rng.randint(4, 29), rng.choice([8, 16])),
            )
        elif alap and kind < 0.45:
            over = dict(cstr_type="CS_ALAP")
        task_type = "TT_Mile" if rng.random() < 0.1 else "TT_Task"
        duration = 0 if task_type == "TT_Mile" else rng.choice([8, 16, 24, 40, 80])
        acts.append(activity(f"A{i}", duration=duration, task_type=task_type, **over))
    links = []
    for i in range(1, n):
        for j in set(rng.sample(range(max(0, i - 8), i), k=min(i, rng.randint(1, 3)))):
            kind = rng.choice(["PR_FS", "PR_FS", "PR_SS", "PR_FF", "PR_SF"])
            links.append(link(f"A{j}", f"A{i}", kind, lag=rng.choice([0, 0, 0, 8, 16])))
    for i in rng.sample(range(n), k=5):
        links.append(link(f"A{i}", "M"))
    return programme(acts + [milestone()], links)


class _FullOnly:
    """Stands in for ForwardTrial to force a full reschedule every time."""

    exact = False

    def __init__(self, *args):
        pass


@pytest.mark.parametrize("seed", range(40))
def test_the_fast_path_gives_exactly_what_a_full_reschedule_does(seed, monkeypatch):
    import app.engine.critical_force as cf

    prog = _random_programme(seed)
    fast = force(prog)
    monkeypatch.setattr(cf, "ForwardTrial", _FullOnly)
    assert force(prog) == fast


@pytest.mark.parametrize("seed", range(10))
def test_as_late_as_possible_work_upstream_falls_back_to_the_full_pass(seed, monkeypatch):
    import app.engine.critical_force as cf

    prog = _random_programme(seed, alap=True)
    fast = force(prog)
    monkeypatch.setattr(cf, "ForwardTrial", _FullOnly)
    assert force(prog) == fast


def test_progress_is_reported_after_every_test():
    seen = []
    critical_force(
        programme(
            [activity("FIRST", duration=24), activity("SECOND", duration=16),
             milestone("GATE"), milestone()],
            [link("FIRST", "SECOND"), link("SECOND", "GATE"), link("GATE", "M")],
        ),
        schedule(
            programme(
                [activity("FIRST", duration=24), activity("SECOND", duration=16),
                 milestone("GATE"), milestone()],
                [link("FIRST", "SECOND"), link("SECOND", "GATE"), link("GATE", "M")],
            )
        ),
        "M",
        progress=lambda done, total: seen.append((done, total)),
    )
    # GATE has no duration to take away, so two are tested, not three.
    assert seen == [(0, 2), (1, 2), (2, 2)]


def test_a_cancelled_run_stops():
    from app.engine.critical_force import Cancelled

    prog = programme([activity("A", duration=40), milestone()], [link("A", "M")])
    with pytest.raises(Cancelled):
        critical_force(prog, schedule(prog), "M", cancelled=lambda: True)


# -- running it in the background -----------------------------------------


def wait_for(client, job_id, seconds=10.0):
    import time

    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        body = client.get(f"/api/critical-force/jobs/{job_id}").json()
        if body["status"] != "running":
            return body
        time.sleep(0.02)
    raise AssertionError("the job did not finish")


def test_a_background_run_gives_the_same_answer_as_a_direct_one(client, minimal_xer):
    body = imported(client, minimal_xer)
    milestone_id = task_id(body, "SYN-130")
    started = client.post(f"/api/programmes/{body['id']}/critical-force/{milestone_id}")
    assert started.status_code == 202
    # A run this small may well be done by the time the response is built.
    assert started.json()["status"] in ("running", "done")

    job = wait_for(client, started.json()["id"])
    direct = client.get(f"/api/programmes/{body['id']}/critical-force/{milestone_id}").json()
    assert job["status"] == "done"
    assert job["result"] == direct
    assert job["done"] == job["total"] > 0


def test_a_wrong_pick_is_refused_before_any_job_starts(client, minimal_xer):
    body = imported(client, minimal_xer)
    url = f"/api/programmes/{body['id']}/critical-force"
    assert client.post(f"{url}/{task_id(body, 'SYN-120')}").status_code == 422
    assert client.post(f"{url}/nope").status_code == 404


def test_an_unknown_job_is_404(client):
    assert client.get("/api/critical-force/jobs/nope").status_code == 404
    assert client.delete("/api/critical-force/jobs/nope").status_code == 404


def test_a_job_can_be_cancelled():
    from app.api.jobs import Job, JobStore

    prog = programme([activity("A", duration=40), milestone()], [link("A", "M")])
    job = Job(id="j", programme_id="p", milestone_id="M")
    job._stop.set()
    JobStore()._run(job, prog, schedule(prog))
    assert job.status == "cancelled"
    assert job.result is None
