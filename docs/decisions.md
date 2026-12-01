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
