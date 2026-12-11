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
| [docs/fixture.md](docs/fixture.md) | The demo programme, checking against a real P6 export, and what each proves |

## Status

**All six phases are in.** Import an XER and change it - drag an activity to a new date, make another shorter or longer, cut a relationship or add one - then read the impact: completion slip, what moved, float eroded, newly critical work and new negative float. Logic that closes a circle is refused and the loop is named. The whole change set applies together and the programme is rescheduled once, because a change event is a set of things that happen rather than a sequence of reschedules. **The viewer is Gantt-Viewer's**, ported in rather than rewritten: the programme grouped by WBS in collapsible bands with rolled-up spans, expand-to-level, a column chooser, relationship lines, multi-key sorting, filters by status, float, milestones, WBS branch, date range and overdue, CSV export, and a print layout with an on-screen preview - whose banner states on every page whether the dates shown are as imported or include proposed changes. A changed activity draws as two bars - where it was and where it is - because that model was already there for baseline comparison. Bars are dragged to push or pull an activity; finished work cannot be. A drag that has not yet been run draws a hollow bar where it was dropped, beside the solid one the activity still occupies.

**Clicking an activity opens it.** A click on its row in the table, or on its bar or row in the chart, opens its details at the head of the side column: its WBS, type, status, % complete, durations, dates, float, constraint and how many links it has. Once a change has moved it, where it was imported sits beside where it is now, and with a P6 baseline loaded, its baseline dates and variance. Below that are the panels for changing it and its logic.

Changes are collected and then **rescheduled**, the way F9 is pressed in P6 - so the impact is the effect of the whole set. Until it is run, the impact panel says it is out of date and will not produce a report. Once run, each changed activity also draws a hollow bar where it was. The impact then becomes a **change report** - a document naming the programme, the change, its effect and the basis it rests on, which prints or saves as a PDF to send on. The scheduler reproduces what P6 does on F9 - both passes, all four relationship types with lags, constraints, milestones, progress, float and the critical path, by longest path or total float. No date arithmetic lives outside it, so every number on screen comes from the pass that matches P6.

**A date only sticks if a constraint holds it, as in P6.** A move picks one of P6's nine primary constraints - Start On, Start On or After, Start On or Before, Mandatory Start, their four finish equivalents, or As Late As Possible - or none. With none, the reschedule puts the activity straight back where its logic and the data date allow, exactly as F9 would, and the impact panel and the report say where it went and what put it there. An existing constraint can be taken off. Nothing is scheduled before the data date, whatever its constraint; a mandatory date before it shows as negative float instead. Each change's constraint and date can be adjusted in the change list itself. A dragged bar sets Start On or After (Finish On or After when the finish is dragged), the softest of them, unless the change already has one.

**A P6 baseline can be loaded beside the programme.** Activities are matched by Activity ID, as P6 does, and the table gains BL start, BL finish and variance columns for activities and WBS bands, with the variance carried into the change report. On the chart, grey is still where an activity was before the change and blue where it is now; the P6 baseline is in the columns and the report, not drawn.

**Views work like layouts in P6.** The View menu in the Programme heading saves the arrangement on screen - grouping, sort, filters and zoom - under a name, and opens it again in one click; Default puts the import arrangement back, and a view changed since it was opened is marked. Views are kept against P6's Project ID, so the next update of the same project opens with them (in this browser - there are no accounts to share them through yet). **Discipline views** are suggested, not made unasked: the programme's disciplines are found from an activity code named Discipline or Trade, from code values that are discipline words, or from discipline words in WBS names, and each one ticked becomes a view filtered to it. Activity codes are read for this - with nested values - and can also be grouped by and filtered on.

**Critical force** answers "what would actually bring this milestone in?". Pick an unfinished milestone and every activity on the driving paths into it - its drivers, theirs, back to the data date - has its remaining duration taken to zero in turn, the programme is rescheduled, and how far the milestone comes in is measured. Each test starts again from the programme as imported. The report leads with the biggest single impact, ranks what pulls it in and what holds it next, says plainly that the figures do not add up, and explains every activity that brought it in by nothing: a parallel chain still holding it, a shared root to cut instead, chains that never meet, or the milestone's own constraint taking over. Off-path work is counted rather than tested, because taking time out of work with float only adds to that float - checked by brute force on random networks, not assumed. It runs in the background with a progress bar and a Stop button, and each test recomputes only what actually moves, which gives exactly the answer a full reschedule does (held to that on random networks) - about 15 seconds for a 3,000-activity programme.

**It is validated against real programmes rather than against the documentation.** Rescheduling Programme A unchanged reproduces P6's own stored output for all 243 unfinished activities: every early start, early finish, late start, late finish, total float and free float matches to the hour, the critical path is the one P6 flagged, and the project finish lands on P6's recorded end date. P6's results are quarantined on `Activity.p6` so the scheduler cannot read them.

**The tool says what it cannot do.** A schedule it gets wrong would look exactly like one it gets right, so every import is checked against what is actually implemented. Anything unsupported - suspend and resume, the Actual Dates out-of-sequence mode, a relationship reaching in from another project - is named on screen before the dates are read, with a count of the activities affected. Anything implemented but never compared against P6 - resource calendars, a calendar built on another one, an expected finish after a change has moved it - is marked unproven rather than presented as fact, and a claim is withdrawn the moment a real programme settles it: three calendars with sixty-six relationships crossing between them stopped being a caveat when a second programme reproduced exactly, and level-of-effort activities, WBS summary activities and the as-late-as-possible constraint stopped being unsupported when a third one showed what P6 does with them. It goes the other way too: links from another project were unproven until that third programme proved they cannot be done, because what they need is not in the file. Programme A reports nothing at all, which is what that check is measured against. Whatever it does find is reproduced in the change report, so a document that leaves the tool carries its own caveats rather than leaving them behind on screen.

```
cd backend
venv\Scripts\activate
pytest
```

525 backend tests run on a fresh clone. The tests that need a programme the size of a real one run against a demo programme committed in `backend/tests/fixtures` - invented, built by `make_demo.py`, and checked against itself, so it catches the engine changing its answers. Ten more check the engine against P6 itself and need a real export, which must never be committed: point `RESCHEDULER_P6_XER` at one kept outside the repository and they run too; without one they skip and say why. The frontend has 543 of its own, 314 of which came with the viewer:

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

This repository is public, so no real programme is ever committed - only invented ones. The demo programme stands in for a real one in the tests; [docs/fixture.md](docs/fixture.md) gives its profile and says exactly what it can and cannot prove. A real export for checking against P6 lives outside the repository and is named by `RESCHEDULER_P6_XER`, or goes in `backend/tests/fixtures/private/`, which is gitignored.

## Deploying

The `Dockerfile` at the root builds the frontend and serves it and the API from one origin. On Render it runs as a Docker web service with `/health` as the health check. Keep it to **one instance**: programmes, change sets and critical force runs are held in memory, so a second instance would not see what the first was given, and a restart or an idle sleep loses them - import the programme again afterwards.
