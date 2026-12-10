# Rescheduler: development phases

Build order is strict: each phase must be solid before the next starts. The calendar engine and the CPM pass (Phases 2-3) are the actual hard problem; if they are a few hours out against P6, nothing built on top of them matters.

## Phase 1: Parsing

- Generic `%T`/`%F`/`%R` tokenizer (pattern ported from Gantt-Viewer - reads each table's `%F` header, never assumes column order; UTF-8 first, cp1252 fallback)
- Tables needed: PROJECT, SCHEDOPTIONS, CALENDAR, PROJWBS, TASK, TASKPRED (RSRC/TASKRSRC later)
- Keep P6's stored scheduled results (early/late dates, total/free float) - they are the test oracle

## Phase 2: Calendar engine

- Parse `clndr_data` (work week shifts, non-working and working exceptions, Excel serial dates)
- Global / project / resource calendars, `TASK.clndr_id`
- `add_work_hours(t, n)` forwards and backwards, `work_hours_between(a, b)`
- Tested in isolation before CPM touches it

## Phase 3: CPM core

- FS / SS / FF / SF with lags; lag calendar from `sched_calendar_on_relationship_lag`
- Forward and backward pass, total and free float
- Activity types: task dependent, start/finish milestones, LOE, WBS summary
- Constraints: soft (SNET, SNLT, FNET, FNLT, Start On, Finish On, ALAP) and hard (mandatory start/finish), primary + secondary, expected finish
- Progress: data date, actuals, remaining duration, out-of-sequence handling (retained logic / progress override / actual dates)
- Schedule options read from the XER (critical definition, float type, open ends, project end for float)

Done and validated against Programme A to the hour: all four relationship types with lags, the lag calendar setting, both passes, total and free float, the critical path, start and finish milestones, the data date and actuals, retained logic and progress override, and the `CS_MSO*` / `CS_MEO*` / mandatory constraints.

Longest-path criticality is in too, so `critical_path_type` is honoured either way.

Still outstanding, because no programme measured here contains an instance of either and code written against the documentation alone is exactly what this project keeps having to correct: **suspend and resume, and the Actual Dates out-of-sequence mode.** LOE and WBS summary activities left this list when Programme C supplied eighteen of them with P6's own answers beside them, the as-late-as-possible constraint left it when the same programme supplied 363, and the expected finish left it on 74 - though what that one still needs is a before-and-after pair of exports rather than another baseline. See decisions 74 to 76. A fourth thing joined the list from the other direction: a relationship reaching in from another project, which decision 78 shows cannot be reproduced at all, because P6 answers it from a schedule run the export does not record. Each needed a fixture that exercises it before it was written, and a sweep of all 199 XER exports on the machine has now found one for every outstanding item - see fixture.md. They are unimplemented rather than unanswerable, and until they are written `limitations.py` names them on import rather than letting a programme that uses them be quietly mis-scheduled.

## Phase 4: Validation against P6

- Re-schedule each fixture XER unchanged; compare early/late dates and float per activity against P6's stored values
- Pass = match to the hour. Every mismatch is investigated, not tolerated

Done, by what is now `backend/tests/test_scheduler_stored.py`: rescheduling Programme A unchanged reproduces P6's own stored output for all 243 unfinished activities - every early and late date, total and free float, the critical path and the project finish. One programme is one programme, though; a second exported XER would test it against a different shape of network.

## Phase 5: The move action and diff

- A move = a temporary constraint, duration change or logic change, then a full re-run

Done. Date moves, duration changes and logic changes are all in, singly and as a set applied together; an activity edit can carry a date and a duration at once. A change that closes a circle is refused by the pass and the loop is named back to the user.
- Diff: completion date delta, critical path changes, float lost per activity, new negative float

## Phase 6: UI

- Import, pick an activity, move it, read the diff

Done. A FastAPI layer (`backend/app/api/`) imports an XER, holds it in memory and runs moves against it; a React page lists the activities, filters to critical or unfinished work, and shows the impact. The browser never does schedule arithmetic - it renders what the pass returned, and the only numbers it computes are hours-to-days for display.

Verified in the browser against the real programme: 432 activities, the two critical ones P6 flags, and a move of PA-3530 reporting the same 5-day slip the API tests assert.

The impact also becomes a change report to send on, and the programme draws as a Gantt chart showing each activity against where it was before the change.

## Later (v2)

- Resource dependent activities and resource levelling
- Longest path / multiple float paths
- XER write-back (undecided)
