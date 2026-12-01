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

Phase 0 - scaffold only. Nothing schedules yet.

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
