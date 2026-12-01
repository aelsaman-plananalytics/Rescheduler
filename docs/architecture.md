# Rescheduler: architecture

Pipeline: XER upload -> parse -> calendar engine + CPM (baseline run) -> apply move -> CPM (what-if run) -> diff -> render.

## 1. The rule everything else follows

The scheduler is a pure function with no I/O and no UI knowledge:

`(activities, relationships, calendars, schedule_options, data_date) -> scheduled activities (early/late dates, total/free float)`

A move never mutates the imported programme; it produces a modified copy that is run through the same function. The diff compares two outputs of that function.

## 2. Backend and frontend responsibilities

| Layer    | Responsibility                                      |
|----------|-----------------------------------------------------|
| Backend  | Parsing, calendar engine, CPM, applying moves, diff |
| Frontend | Picking the move, presenting the diff               |

## 3. XER tables used

| Table        | Used for                                                        |
|--------------|-----------------------------------------------------------------|
| PROJECT      | Data date (`last_recalc_date`), project calendar, defaults      |
| SCHEDOPTIONS | Lag calendar, float type, retained logic, critical definition   |
| CALENDAR     | Work weeks, exceptions (`clndr_data`), hours per day            |
| PROJWBS      | WBS tree, WBS summary activities                                |
| TASK         | Activities, types, durations, constraints, progress, P6 results |
| TASKPRED     | Logic links, types, lags                                        |

## 4. Units

All durations and lags are work hours, exactly as P6 stores them. Days are a display concern only.

## 5. Repository layout

| Path                 | Contents                                                        |
|----------------------|------------------------------------------------------------------|
| `backend/app/parsing/` | XER tokenizer and per-table parsing                            |
| `backend/app/engine/`  | `calendars.py`, `cpm.py` - the scheduler                       |
| `backend/tests/`       | Tests and fixtures (`fixtures/private/` is gitignored)         |
| `backend/scripts/`     | One-off and maintenance scripts                                |
| `frontend/`            | React 18 + TypeScript + Vite                                   |
| `docs/`                | This directory. `decisions.md` is an append-only running log   |

Backend is Python 3.13 on FastAPI, with the virtualenv at `backend/venv`. Development machine is Windows on ARM64.
