"""The two things the UI needs: import a programme, and move something in it.

Both are thin. Importing parses and schedules; moving applies the change to a
copy, reschedules, and diffs. No date arithmetic lives here - every date the
API returns came out of the pass that matches P6.
"""

from fastapi import APIRouter, File, HTTPException, UploadFile

from app.api.schemas import DiffOut, MoveIn, ProgrammeOut
from app.api.store import store
from app.engine.diff import diff_schedules
from app.engine.moves import DateMove, apply_move
from app.engine.network import CircularLogicError
from app.engine.scheduler import schedule
from app.parsing import XerParseError, parse_programme

router = APIRouter(prefix="/api")

MAX_UPLOAD_BYTES = 64 * 1024 * 1024


@router.post("/programmes", response_model=ProgrammeOut)
async def import_programme(file: UploadFile = File(...)) -> ProgrammeOut:
    """Parse an XER, schedule it untouched, and hand back the baseline."""
    content = await file.read()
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
    except CircularLogicError as exc:
        raise HTTPException(422, str(exc))

    name = file.filename or "programme"
    programme_id = store.add(programme, baseline, name)
    return ProgrammeOut.build(programme_id, programme, baseline, name)


@router.get("/programmes/{programme_id}", response_model=ProgrammeOut)
def get_programme(programme_id: str) -> ProgrammeOut:
    held = _held(programme_id)
    return ProgrammeOut.build(programme_id, held.programme, held.baseline, held.name)


@router.post("/programmes/{programme_id}/move", response_model=DiffOut)
def move_activity(programme_id: str, move: MoveIn) -> DiffOut:
    """Apply one drag and report what it did.

    The held programme is never modified; apply_move works on a copy, so the
    baseline stays available and a second move starts from the original rather
    than compounding on the first.
    """
    held = _held(programme_id)
    if move.task_id not in held.programme.activities:
        raise HTTPException(404, f"no activity {move.task_id!r} in this programme")
    if move.anchor not in ("start", "finish"):
        raise HTTPException(400, "anchor must be 'start' or 'finish'")

    result = apply_move(
        held.programme,
        DateMove(
            task_id=move.task_id,
            to=move.to,
            anchor=move.anchor,
            constraint=move.constraint,
        ),
    )

    try:
        after = schedule(result.programme)
    except CircularLogicError as exc:
        raise HTTPException(422, str(exc))

    diff = diff_schedules(held.baseline, after, held.programme)
    return DiffOut.build(diff, held.programme, result.replaced_constraint)


def _held(programme_id: str):
    held = store.get(programme_id)
    if held is None:
        raise HTTPException(
            404, "that programme is no longer loaded - import the file again"
        )
    return held
