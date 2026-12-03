# Rescheduler

A what-if rescheduler for Primavera P6 programmes (XER exports). Import an XER, move an activity or a date, and the programme is rescheduled the way P6 would (calendars, logic, lags, constraints, activity types, progress) - then shown as a diff against the original: completion date movement, critical path changes, float erosion, new negative float.

- **Backend:** Python (FastAPI) in `backend/`. XER parsing, the calendar engine and the CPM scheduler.
- **Frontend:** React + TypeScript (Vite) in `frontend/`. The move action and the before/after diff view.

## Documentation

| Document | Covers |
|----------|--------|
| [docs/architecture.md](docs/architecture.md) | The pipeline, backend/frontend split, repository layout |
| [docs/development-phases.md](docs/development-phases.md) | Build order - parsing, calendars, CPM, validation, move + diff, UI |
| [docs/decisions.md](docs/decisions.md) | Running log of decisions: what was decided, why, what it rules out |
| [docs/p6-scheduling.md](docs/p6-scheduling.md) | The P6 behaviour the scheduler has to reproduce |
| [docs/xer-format.md](docs/xer-format.md) | XER format reference - tables, fields, `clndr_data` |
| [docs/fixture.md](docs/fixture.md) | The test programme and what it does and does not exercise |

## Status

**Phases 1 (parsing), 2 (calendar engine) and 3 (CPM core) complete.** An XER parses into a `Programme`, `clndr_data` becomes work weeks and exceptions, and the scheduler reproduces what P6 does on F9 - both passes, all four relationship types with lags, constraints, milestones, progress, float and the critical path.

It is validated against the real programme rather than against the documentation. Rescheduling Programme A unchanged reproduces P6's own stored output for all 243 unfinished activities: every early start, early finish, late start, late finish, total float and free float matches to the hour, the critical path is the one P6 flagged, and the project finish lands on P6's recorded end date. P6's results are quarantined on `Activity.p6` so the scheduler cannot read them.

Not yet covered, because Programme A exercises none of it: LOE and WBS summary activities, ALAP, expected finish, and the Actual Dates out-of-sequence mode.

**All six phases are in.** Import an XER, pick an activity, drag it to a date, and read the impact: completion slip, what moved, float eroded, newly critical work and new negative float. No date arithmetic lives outside the scheduler, so every number on screen comes from the pass that matches P6.

Not yet covered, because Programme A exercises none of it: LOE and WBS summary activities, ALAP, expected finish, and the Actual Dates out-of-sequence mode.

```
cd backend
venv\Scripts\activate
pytest
```

207 backend tests with the real fixture present, 159 without it - the private-fixture tests skip rather than fail, so a fresh clone is green. The frontend has 10 of its own:

```
cd frontend
npm install
npm test
```

## Running locally

```
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload

cd frontend
npm install
npm run dev
```

## Test data

Real client programmes go in `backend/tests/fixtures/private/`, which is gitignored. Only synthetic fixtures are committed.
