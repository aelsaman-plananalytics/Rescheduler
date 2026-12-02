# Design decisions

Running log of decisions that aren't obvious from [development-phases.md](development-phases.md) or [architecture.md](architecture.md) alone - what was decided, why, and what it rules out.

## 1. It is a viewer: the XER is read-only, nothing is ever written back

A move is applied in memory and shown as a diff. The tool never produces or modifies an XER for re-import into P6 - that is ruled out, not parked.

**Why:** the value is seeing the impact of a change. Changes to the programme itself are made in P6, by the planner.

## 2. P6's own stored results are the test oracle

A scheduled XER already holds P6's early/late dates and float in TASK. Every fixture is re-scheduled unchanged and compared against those values.

**Why:** "looks right" is not a test. Matching P6 to the hour on real programmes is.

## 3. Real client programmes are never committed

They live in `backend/tests/fixtures/private/` (gitignored). Committed fixtures are synthetic.

## 4. Features missing from the real fixture are built from the format and known P6 behaviour

The fixture (Programme A, P6 v22.12) has one calendar, no LOE / WBS summary, no hard constraints, no resources, no negative float. These are still implemented, since other people's programmes will contain them, from the XER format and documented P6 behaviour, and covered with synthetic fixtures. No further real test programmes are coming.

## 5. Exact P6 behaviour

The scheduler does what P6's Schedule (F9) does, same results. Any edit P6 allows a planner (constraints including mandatory, durations, logic and lags, progress) is a valid move, followed by a full reschedule. Negative float is produced where P6 would produce it.

## 6. Standalone

Not part of Gantt-Viewer. No accounts, database or auth.

## 7. Logic stays lean on lags

Any schedule logic proposed in tests, synthetic fixtures or examples uses lags sparingly, and prefers restructuring the logic over inserting a lag.

**Why:** heavy lag use is poor planning practice - it hides real sequencing in a number that no one can audit. The scheduler must of course calculate lags exactly as P6 does, including the 22 in the Programme A fixture; this is about what the project's own example logic looks like, not about what it supports.

## 8. Parsing patterns are ported from Gantt-Viewer, not imported from it

Gantt-Viewer (the other XER app in this workspace) is a reference, not a dependency. Its generic `%T`/`%F`/`%R` tokenizer pattern - read each table's own `%F` header, never assume column order - and its per-file encoding rule (UTF-8 first, cp1252 on decode error) are reimplemented here. Nothing is imported, and nothing else carries over.

**Why:** the two apps want different things from the same file. Gantt-Viewer draws bars on a day scale, so it converts hours to days at a hardcoded 8h/day and parses P6 timestamps to a date, discarding the time. Both are wrong here: this project keeps work hours throughout, needs the hour to tell an 08:00 start milestone from a 16:00 finish milestone, and cannot assume 8h/day for any calendar but the one it happens to be reading. Its relationship parser also keys on `task_code` and drops links whose far end is absent, which a CPM pass cannot do - external links have to survive.

Its line-oriented tokenizer additionally cannot read `clndr_data`, which Gantt-Viewer never parses. See [xer-format.md](xer-format.md).

## 9. The tokenizer accumulates multi-line `%R` records rather than assuming one line is one row

A `%R` record is read until the next `%T` / `%F` / `%R` / `%E` marker, and the intervening physical lines are joined back together with newlines intact.

**Why:** `CALENDAR.clndr_data` is a single field holding P6's nested-bracket blob, and some exports write it across many lines. A line-oriented reader keeps only the first fragment, pads the rest of the row with empty strings, and yields a calendar that looks like a valid row while having lost its work week and every exception - which a scheduler would then use to produce confidently wrong dates. This is the one parsing failure here that is silent rather than loud, so it is handled at the tokenizer rather than patched later.

The Programme A export happens to write `clndr_data` on one line, so it does not exercise this at all. `sample_minimal.xer` does, deliberately.

**What it rules out:** reusing Gantt-Viewer's tokenizer as-is. It is line-oriented, which is correct for an app that never parses calendars.

## 10. P6's stored results live on a separate object from the activity's inputs

`Activity` carries what the scheduler may read. `Activity.p6` (a `P6Result`) carries P6's early/late dates, total and free float, and driving-path flags.

**Why:** those stored values are the test oracle (decision 2). If they sat alongside the inputs, a forward pass could read `early_start_date` - the very number it is supposed to be deriving - and the validation in Phase 4 would pass by construction. Separating them makes that mistake visible in the code rather than invisible in the results.

## 11. Scheduling options are read from SCHEDOPTIONS first, PROJECT second, documented defaults last

A non-blank value in SCHEDOPTIONS wins; otherwise the same-named PROJECT column is used; otherwise the default on `ScheduleOptions`.

**Why:** in the Programme A export PROJECT's `%F` header carries no `sched_*` column at all beyond `sched_wbs_heir_type`, so a reader that starts from PROJECT finds nothing and silently schedules on defaults - progress override instead of retained logic, start float instead of finish float, the wrong lag calendar. Other exports do populate the PROJECT columns, so this is a precedence order rather than a hard requirement on either table.

## 12. External relationships are kept; relationships whose successor is absent are dropped

A TASKPRED row whose `pred_proj_id` differs from its `proj_id` is parsed and flagged `is_external`. A row whose *successor* is not in the file is dropped.

**Why:** an external predecessor is a real constraint whose far end is simply not in a single-project export - the successor's `external_early_start_date` / `external_late_end_date` stand in for it per `sched_outer_depend_type`, so discarding the row would silently loosen the schedule. A row whose successor is absent, by contrast, has nothing in this file to constrain.

Programme A contains no external links, so this is covered by `sample_minimal.xer` alone.

## 13. A blank cell is not zero

`None` and `0.0` are kept distinct throughout the parsed model.

**Why:** in TASK they mean opposite things. A complete activity carries no `total_float_hr_cnt` at all; a critical one carries `0`. Coercing blank to zero would turn all 189 complete activities in Programme A into critical ones, and Phase 4 would be validating float against 432 activities when only 243 have a stored value to validate against.
