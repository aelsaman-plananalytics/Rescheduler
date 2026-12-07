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

**All six phases are in.** Import an XER and change it - drag an activity to a new date, make another shorter or longer, cut a relationship or add one - then read the impact: completion slip, what moved, float eroded, newly critical work and new negative float. Logic that closes a circle is refused and the loop is named. The whole change set applies together and the programme is rescheduled once, because a change event is a set of things that happen rather than a sequence of reschedules. **The viewer is Gantt-Viewer's**, ported in rather than rewritten: the programme grouped by WBS in collapsible bands with rolled-up spans, expand-to-level, a column chooser, relationship lines, multi-key sorting, filters by status, float, milestones, WBS branch, date range and overdue, CSV export, and a print layout with an on-screen preview - whose banner states on every page whether the dates shown are as imported or include proposed changes. A changed activity draws as two bars - where it was and where it is - because that model was already there for baseline comparison. Bars are dragged to push or pull an activity; finished work cannot be. A drag that has not yet been run draws a hollow bar where it was dropped, beside the solid one the activity still occupies.

Changes are collected and then **rescheduled**, the way F9 is pressed in P6 - so the impact is the effect of the whole set. Until it is run, the impact panel says it is out of date and will not produce a report. Once run, each changed activity also draws a hollow bar where it was. The impact then becomes a **change report** - a document naming the programme, the change, its effect and the basis it rests on, which prints or saves as a PDF to send on. The scheduler reproduces what P6 does on F9 - both passes, all four relationship types with lags, constraints, milestones, progress, float and the critical path, by longest path or total float. No date arithmetic lives outside it, so every number on screen comes from the pass that matches P6.

**It is validated against real programmes rather than against the documentation.** Rescheduling Programme A unchanged reproduces P6's own stored output for all 243 unfinished activities: every early start, early finish, late start, late finish, total float and free float matches to the hour, the critical path is the one P6 flagged, and the project finish lands on P6's recorded end date. P6's results are quarantined on `Activity.p6` so the scheduler cannot read them.

**The tool says what it cannot do.** A schedule it gets wrong would look exactly like one it gets right, so every import is checked against what is actually implemented. Anything unsupported - suspend and resume, the Actual Dates out-of-sequence mode, a relationship reaching in from another project - is named on screen before the dates are read, with a count of the activities affected. Anything implemented but never compared against P6 - resource calendars, a calendar built on another one, an expected finish after a change has moved it - is marked unproven rather than presented as fact, and a claim is withdrawn the moment a real programme settles it: three calendars with sixty-six relationships crossing between them stopped being a caveat when a second programme reproduced exactly, and level-of-effort activities, WBS summary activities and the as-late-as-possible constraint stopped being unsupported when a third one showed what P6 does with them. It goes the other way too: links from another project were unproven until that third programme proved they cannot be done, because what they need is not in the file. Programme A reports nothing at all, which is what that check is measured against. Whatever it does find is reproduced in the change report, so a document that leaves the tool carries its own caveats rather than leaving them behind on screen.

```
cd backend
venv\Scripts\activate
pytest
```

344 backend tests with the real fixture present, 286 without it - the private-fixture tests skip rather than fail, so a fresh clone is green. The frontend has 400 of its own, 314 of which came with the viewer:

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

Or build once and serve the UI and the API from a single origin, which is what the image does:

```
docker build -t rescheduler .
docker run -p 8000:8000 rescheduler
```

## Test data

Real client programmes go in `backend/tests/fixtures/private/`, which is gitignored. Only synthetic fixtures are committed.
