# Test fixtures

## The real programme: BLSS

`backend/tests/fixtures/private/BLSSRev001-1-1 DD011226.xer` - gitignored, never committed.

P6 v22.12, exported 2026-11-30. Project `BLSSRev001-1-1`. Data date (`last_recalc_date`) 2026-12-01 00:00, scheduled finish 2027-11-19 16:00.

**Tables present:** CURRTYPE, FINTMPL, NONWORK, OBS, UDFTYPE, PROJECT, CALENDAR, SCHEDOPTIONS, PROJWBS (73), TASK (432), TASKPRED (569), UDFVALUE.

**Activities (432):** 314 `TT_Task`, 105 `TT_FinMile`, 13 `TT_Mile`. 189 complete, 20 active, 223 not started.

**Logic (569 links):** 364 FS, 169 FF, 18 SS, 18 SF. 22 non-zero lags, all positive, 8-232h - one of them 172h, a calendar month.

**Constraints:** 16 `CS_MSOA`, 13 `CS_MEOA` (both soft), 1 secondary `CS_MEOB`. No mandatory constraints.

**Calendar:** one only - "Mott MacDonald Calendar" (id 1184, `CA_Base`). Mon-Fri 08:00-16:00, 8h/day, 40h/week, 172h/month, 303 non-working exceptions.

**Edge cases it does contain:** 3 out-of-sequence FS links (successor started while the predecessor is incomplete), 6 open activities with no successor, 2 activities at total float <= 0.

**Other:** `duration_type` is `DT_FixedDUR2` / `DT_FixedDrtn`. `complete_pct_type` is `CP_Drtn` (402) / `CP_Phys` (30). No resources, no external links, no negative float.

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
| `enable_multiple_longest_path_calc` | `N` |

From PROJECT: `critical_path_type=CT_TotFloat`, `critical_drtn_hr_cnt=0`.

**Read SCHEDOPTIONS first.** In this export the scheduling options live there and the same-named PROJECT columns are empty. Code that reads `PROJECT.sched_*` gets nothing and silently falls back to wrong defaults.

## Synthetic fixtures

Committed fixtures are synthetic, and cover what BLSS does not: LOE, WBS summary activities, mandatory constraints, multiple calendars, resources, external links and negative float. No further real programmes are coming, so these are written from the format reference and documented P6 behaviour.
