# Test fixtures

## The demo programme

`backend/tests/fixtures/demo_programme.xer`, built by `make_demo.py` beside it. An invented programme, committed, so the tests that need a programme the size and shape of a real one always run - they used to skip whenever the real file was absent, which on a fresh clone was always.

**It is not evidence about P6.** Its early and late dates, floats and critical flags are this tool's own answers, written in when the file was built. Tests that compare the engine against "the stored dates" in it are regression tests: they catch the engine changing its answer, not the engine disagreeing with P6. `test_the_generator_reproduces_the_file` holds the file to the generator, byte for byte, so it cannot be hand-edited without the suite saying so. Re-run the generator only on purpose, after a change meant to change the engine's answers, and say so in the commit.

Every figure below is asserted in `test_demo_fixture.py`.

- **Encoding: cp1252** - the task names carry an e-acute, so the file is not valid UTF-8 and every parse goes through the fallback.
- **Tables:** CURRTYPE (1), PROJECT (1), SCHEDOPTIONS (1), CALENDAR (2), PROJWBS (36), TASK (346), TASKPRED (518), UDFTYPE (1), UDFVALUE (40).
- **Dates:** data date 2027-03-01 00:00, scheduled finish 2029-10-23 08:00, no must-finish-by.
- **Activities (346):** 309 tasks, 36 finish milestones, 1 start milestone. 92 complete, 19 in progress, 235 not started.
- **Logic (518 links):** 375 FS, 76 FF, 50 SS, 17 SF. 25 positive lags, 8 to 120 hours. One activity starts the programme and one finishes it; nothing else is open-ended.
- **Retained logic:** 19 FS links where the successor started before its predecessor finished.
- **Constraints:** 16 `CS_MSOA`, 11 `CS_MEOA` (some written at 17:00, after the working day, as real exports do), 2 `CS_ALAP`, and one secondary `CS_MEOB`. No mandatory constraints.
- **Calendars:** the project default, Monday to Friday 08:00-16:00 carrying every England and Wales bank holiday from 2003 to 2036 (272 exceptions); and a six-day calendar of two shifts, 07:00-12:00 and 13:00-17:00, used by 23 activities.
- **Float:** stored on the 254 unfinished activities, from -144 to 4,904 hours; 68 at zero or below.
- **Options:** the same SCHEDOPTIONS as Programme A below, and like it, PROJECT carries none of them.

Nothing in it is outside what the engine has matched P6 on, so the limitations check reports nothing for it.

## Checking against P6 itself

Only a real export can do that, and a real programme must never be committed - this repository is public. Set `RESCHEDULER_P6_XER` to a real `.xer` kept anywhere outside it (or drop one in `backend/tests/fixtures/private/`, which is gitignored), and `test_scheduler_stored.py` runs every check a second time against it: all four dates on every unfinished activity, both floats, the project finish and the critical path, to the minute. Without one those checks skip, and say why.

## The real programme the engine was first validated on: Programme A

Not in the repository. Kept here as the record of what was matched, and what the demo's profile was modelled on.

P6 v22.12, exported 2026-11-30. Data date (`last_recalc_date`) 2026-12-01 00:00, scheduled finish (`scd_end_date`) 2027-11-19 16:00.

Every figure below was read back off the file itself, not taken from the export notes.

**Encoding: cp1252.** This file is not valid UTF-8, so it exercises the fallback path described in [xer-format.md](xer-format.md) on every parse. A parser hardcoded to UTF-8 fails on it immediately.

**Tables present:** CURRTYPE (17), FINTMPL (1), NONWORK (7), OBS (1), UDFTYPE (4), PROJECT (1), CALENDAR (1), SCHEDOPTIONS (1), PROJWBS (73), TASK (432), TASKPRED (569), UDFVALUE (62).

**Activities (432):** 314 `TT_Task`, 105 `TT_FinMile`, 13 `TT_Mile`. 189 complete, 20 active, 223 not started.

**Logic (569 links):** 364 FS, 169 FF, 18 SS, 18 SF. 22 non-zero lags, all positive, 8-232h - one of them 172h, a calendar month.

**Constraints:** 16 `CS_MSOA`, 13 `CS_MEOA` (both soft), 1 secondary `CS_MEOB`. No mandatory constraints.

**Calendar:** one only (`CA_Base`), which is also the PROJECT default. Mon-Fri 08:00-16:00. `day_hr_cnt` 8, `week_hr_cnt` 40, `month_hr_cnt` 172, `year_hr_cnt` 2000. 303 exception days. Its `clndr_data` is 7837 characters on a single line - this file does not exercise the multi-line case, so a tokenizer that mishandles it will still pass here and fail on someone else's export.

**Other:** `duration_type` is `DT_FixedDUR2` (272) / `DT_FixedDrtn` (160). `complete_pct_type` is `CP_Drtn` (402) / `CP_Phys` (30). No resources. No external links - every TASKPRED row has `pred_proj_id` equal to `proj_id`.

### Open ends

Worth stating precisely, because the loose version of this number is misleading:

- **88 activities have no successor.** 82 of them are complete, 6 are not. All 88 are open ends for the backward pass, and with `sched_use_project_end_date_for_float=Y` all 88 take their late dates from the project end.
- **90 activities have no predecessor**, all of them complete.
- 79 activities have neither.

The 6 incomplete activities with no successor - the ones that matter for the forward pass - are PA-3340, PA-3350, PA-3430, PA-1730 ("Planned Completion"), PA-3800 and PA-3530.

`plan_end_date` is empty, so there is no must-finish-by date. Open-end late dates therefore come from `scd_end_date`, not from a project constraint.

### Out-of-sequence progress

3 FS links where the successor has started and the predecessor has not finished:

| Predecessor | Successor | Successor status |
|-------------|-----------|------------------|
| PA-1870 (not started) | PA-2550 | active |
| PA-1870 (not started) | PA-450  | active |
| PA-370 (not started)  | PA-450  | active |

With `sched_retained_logic=Y` the remaining work on PA-2550 and PA-450 still waits on its logic. These three links are the whole of the retained-logic evidence in this fixture.

### Float

`total_float_hr_cnt` is populated on **243 of 432** activities - the 189 complete ones carry none. Phase 4 can therefore validate float against P6 on 243 activities, not on the full set.

Range is 0 to 1912 hours. No negative float anywhere; exactly 2 activities sit at total float 0.

### Its SCHEDOPTIONS

| Setting | Value |
|---------|-------|
| `sched_retained_logic` | `Y` |
| `sched_progress_override` | `N` |
| `sched_calendar_on_relationship_lag` | `rcal_Predecessor` |
| `sched_float_type` | `FT_FF` (finish float) |
| `sched_use_expect_end_flag` | `Y` |
| `sched_use_project_end_date_for_float` | `Y` |
| `sched_open_critical_flag` | `N` |
| `sched_outer_depend_type` | `SD_Both` |
| `sched_lag_early_start_flag` | `Y` |
| `sched_setplantoforecast` | `N` |
| `enable_multiple_longest_path_calc` | `N` |
| `limit_multiple_longest_path_calc` | `Y` |
| `max_multiple_longest_path` | `10` |
| `use_total_float_multiple_longest_paths` | `Y` |

From PROJECT: `critical_path_type=CT_TotFloat`, `critical_drtn_hr_cnt=0`.

**Read SCHEDOPTIONS first.** The scheduling options are not merely blank in PROJECT - PROJECT's `%F` header carries no `sched_*` column at all except `sched_wbs_heir_type`. Code that reaches for `PROJECT.sched_retained_logic` gets a `KeyError` or a silent empty string depending on how the row dict is built, and then schedules on wrong defaults.

## Synthetic fixtures

Committed fixtures are synthetic, and cover what Programme A does not: LOE and WBS summary activities, mandatory constraints, several calendars, resources, external links, negative float, and a `clndr_data` field broken across lines. These are written from the format reference and documented P6 behaviour, so they demonstrate that a path runs - they do not prove it matches P6. The spanning rules the LOE and WBS fixtures pin down are the exception: those were read off Programme C's own P6 results first and written as tests afterwards.

## The third real programme: Programme C

Not in the repository either. A highways baseline: 12,062 activities, 18,663
relationships, 28 calendars, nothing started. It is the only one here that
contains level-of-effort activities (12), WBS summary activities (6),
fractional durations, split shifts, ALAP constraints and expected finish
dates, and what it has settled so far is recorded in decisions 72 to 78. It
does not quite reproduce: of its 12,062 activities, four differ from P6's,
and every other mismatch is downstream of those four. All four are driven
across a project boundary, which no reading of this file can settle - the
limitations panel now says so rather than calling it unproven.

## The second real programme: Programme B

Not in the repository either, and not needed by the suite. It was run against its own stored P6 results once, and what it settled is recorded in decisions 69 and 71: a start constraint landing in non-working time, free float on an open end, and multi-calendar scheduling. 255 activities, 392 relationships, three base calendars with 66 relationships crossing between them, all four relationship types, 125 of them complete.

## The programmes that would settle what is left

Two of the three things still unimplemented were held up on the same excuse -
no programme to hand contained an instance - and that excuse expired. A sweep
of every XER export on the machine, 199 of them, found all three:

- **Suspend and resume.** Two exports of the same hospital programme, nine
  suspended activities each, with P6's own dates beside them.
- **The Actual Dates out-of-sequence mode.** One 60-activity file, which sets
  neither retained logic nor progress override.
- **An expected finish after a change has moved it, and what constraint P6
  writes when a bar is dragged.** Several before-and-after pairs of the same
  project, which is the shape both of those questions need.

None of the three is implemented yet, and the hospital programme is not a
cheap one to take on: its 1,804 activities include 407 resource-dependent
ones, and it has 139 activities whose early dates are wrong on their own
account - a programme's worth of work before the nine suspended ones can even
be read. What has changed is only that the answers are now obtainable rather
than absent, and the limitations panel can stop saying "needs a fixture that
exercises it" and start saying "not done yet".
