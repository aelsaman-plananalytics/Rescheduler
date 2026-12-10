"""The two things the UI needs: import a programme, and move something in it.

Both are thin. Importing parses and schedules; moving applies the change to a
copy, reschedules, and diffs. No date arithmetic lives here - every date the
API returns came out of the pass that matches P6.
"""

from fastapi import APIRouter, File, HTTPException, UploadFile

from app.api.schemas import (
    BaselineOut,
    ChangesIn,
    CriticalForceJobOut,
    CriticalForceOut,
    DiffOut,
    ProgrammeOut,
    PulledBackOut,
)
from app.api.jobs import jobs
from app.api.store import store
from app.engine.baseline import compare, read_baseline
from app.engine.critical_force import check_milestone, critical_force
from app.engine.diff import diff_schedules
from app.engine.edits import Edit, LinkEdit, apply_edits
from app.engine.scheduler import schedule
from app.parsing import XerParseError, parse_programme

router = APIRouter(prefix="/api")

MAX_UPLOAD_BYTES = 64 * 1024 * 1024


@router.post("/programmes", response_model=ProgrammeOut)
def import_programme(file: UploadFile = File(...)) -> ProgrammeOut:
    """Parse an XER, schedule it untouched, and hand back the baseline.
    
    Deliberately sync rather than async: scheduling is CPU-bound and, on a
    large programme, slow. An async route runs on the event loop, so the work
    would block every other request - including the UI, which main.py mounts
    on this same app. A plain def goes to the threadpool instead, which is
    what apply_changes below already does.
    """
    content = file.file.read()
    if not content:
        raise HTTPException(400, "that file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "that file is larger than this tool will read")

    try:
        programme = parse_programme(content)
    except XerParseError as exc:
        raise HTTPException(400, f"that does not look like an XER export: {exc}")

    if programme.data_date is None:
        raise HTTPException(
            400, "this export has no data date, so there is nothing to schedule from"
        )

    try:
        baseline = schedule(programme)
    except ValueError as exc:
        # Circular logic and a bad calendar are both ValueErrors, and both are
        # facts about the file that the user needs told rather than a fault.
        raise HTTPException(422, str(exc))

    name = file.filename or "programme"
    programme_id = store.add(programme, baseline, name)
    return ProgrammeOut.build(programme_id, programme, baseline, name)


@router.get("/programmes/{programme_id}", response_model=ProgrammeOut)
def get_programme(programme_id: str) -> ProgrammeOut:
    held = _held(programme_id)
    return ProgrammeOut.build(programme_id, held.programme, held.baseline, held.name)


@router.post("/programmes/{programme_id}/changes", response_model=DiffOut)
def apply_changes(programme_id: str, changes: ChangesIn) -> DiffOut:
    """Apply every proposed change together, then report what they did.

    They go on in one pass and the programme is rescheduled once, because a
    change event is a set of things that happen rather than a sequence of
    reschedules - changing two activities and rescheduling between them answers
    a different question.

    The held programme is never modified; apply_edits works on a copy, so the
    baseline stays available and the next set starts from the original rather
    than compounding on this one.
    """
    held = _held(programme_id)
    for edit in changes.edits:
        if edit.task_id not in held.programme.activities:
            raise HTTPException(404, f"no activity {edit.task_id!r} in this programme")
        if edit.anchor not in ("start", "finish"):
            raise HTTPException(400, "anchor must be 'start' or 'finish'")

    for link in changes.links:
        for task_id in (link.pred_task_id, link.task_id):
            if task_id not in held.programme.activities:
                raise HTTPException(404, f"no activity {task_id!r} in this programme")

    try:
        result = apply_edits(
            held.programme,
            [
                Edit(
                    task_id=e.task_id,
                    to=e.to,
                    anchor=e.anchor,
                    constraint=e.constraint,
                    duration_hours=e.duration_hours,
                    constraint2=e.constraint2,
                    to2=e.to2,
                )
                for e in changes.edits
            ],
            [
                LinkEdit(
                    pred_task_id=l.pred_task_id,
                    task_id=l.task_id,
                    action=l.action,
                    pred_type=l.pred_type,
                    lag_hr_cnt=l.lag_hr_cnt,
                )
                for l in changes.links
            ],
        )
        after = schedule(result.programme)
    except ValueError as exc:
        # Circular logic is a ValueError too, and both are the user's to fix.
        raise HTTPException(422, str(exc))

    diff = diff_schedules(held.baseline, after, held.programme)
    comparison = (
        compare(result.programme, after, held.project_baseline)
        if held.project_baseline
        else None
    )
    pulled_back = [
        PulledBackOut.build(p, held.programme, after) for p in result.pulled_back
    ]
    return DiffOut.build(diff, held.programme, result.replaced, comparison, pulled_back)


@router.post("/programmes/{programme_id}/baseline", response_model=BaselineOut)
def import_baseline(programme_id: str, file: UploadFile = File(...)) -> BaselineOut:
    """Attach a P6 baseline export and measure the programme against it.

    Replaces any baseline already attached. The baseline is read, not
    rescheduled: its dates are the ones P6 stored, because a baseline is a
    record of what was planned.
    """
    held = _held(programme_id)
    content = file.file.read()
    if not content:
        raise HTTPException(400, "that file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "that file is larger than this tool will read")

    try:
        parsed = parse_programme(content)
    except XerParseError as exc:
        raise HTTPException(400, f"that does not look like an XER export: {exc}")
    if not parsed.activities:
        raise HTTPException(400, "that baseline has no activities in it")

    project_baseline = read_baseline(parsed, file.filename or "baseline")
    try:
        comparison = compare(held.programme, held.baseline, project_baseline)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    if not comparison.activities:
        raise HTTPException(
            422,
            "no Activity IDs in that file match this programme - is it a baseline "
            "of the same project?",
        )

    # Attached only once it has been measured, so a file that fails above
    # leaves any baseline already attached in place.
    store.set_project_baseline(programme_id, project_baseline)
    return BaselineOut.build(comparison)


@router.get(
    "/programmes/{programme_id}/critical-force/{task_id}",
    response_model=CriticalForceOut,
)
def run_critical_force(programme_id: str, task_id: str) -> CriticalForceOut:
    """Zero each of a milestone's predecessors in turn and measure the pull.

    Run against the programme as imported, not against a change set: the
    question is what is holding the milestone in the programme as it stands.
    """
    held = _held(programme_id)
    if task_id not in held.programme.activities:
        raise HTTPException(404, f"no activity {task_id!r} in this programme")
    try:
        result = critical_force(held.programme, held.baseline, task_id)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    return CriticalForceOut.build(result)


@router.post(
    "/programmes/{programme_id}/critical-force/{task_id}",
    response_model=CriticalForceJobOut,
    status_code=202,
)
def start_critical_force(programme_id: str, task_id: str) -> CriticalForceJobOut:
    """Start critical force in the background and return at once.

    The milestone is checked here, before the job starts, so a wrong pick is
    refused straight away rather than reported as a failed job.
    """
    held = _held(programme_id)
    try:
        check_milestone(held.programme, task_id)
    except KeyError:
        raise HTTPException(404, f"no activity {task_id!r} in this programme")
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    job = jobs.start(programme_id, held.programme, held.baseline, task_id)
    return CriticalForceJobOut.build(job)


@router.get("/critical-force/jobs/{job_id}", response_model=CriticalForceJobOut)
def get_critical_force_job(job_id: str) -> CriticalForceJobOut:
    job = jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "that run has finished and been cleared, or never existed")
    return CriticalForceJobOut.build(job)


@router.delete("/critical-force/jobs/{job_id}", response_model=CriticalForceJobOut)
def cancel_critical_force_job(job_id: str) -> CriticalForceJobOut:
    """Stop a run. It stops before its next test, so not quite at once."""
    job = jobs.cancel(job_id)
    if job is None:
        raise HTTPException(404, "that run has finished and been cleared, or never existed")
    return CriticalForceJobOut.build(job)


@router.delete("/programmes/{programme_id}/baseline", status_code=204)
def remove_baseline(programme_id: str) -> None:
    _held(programme_id)
    store.set_project_baseline(programme_id, None)


def _held(programme_id: str):
    held = store.get(programme_id)
    if held is None:
        raise HTTPException(
            404, "that programme is no longer loaded - import the file again"
        )
    return held
