# XER format reference

What the parser has to cope with, and what each field means. Everything here is the file format itself, independent of any one programme.

## General structure

Tab-separated. An `ERMHDR` header line (version, export date, ...), then per table:

```
%T  <table name>
%F  <field names, tab-separated>
%R  <values, tab-separated>
%R  ...
```

The file ends with `%E`.

Dates are `YYYY-MM-DD HH:MM`. All durations, lags and float are **hours** (`*_hr_cnt`). Days are a display concern only.

Field order is not guaranteed between exports - always read each table's own `%F` header rather than assuming column positions.

Encoding varies by P6 install and export settings: try UTF-8 first and fall back to cp1252 on a decode error. Guessing cp1252 outright is unsafe, because it decodes every byte value without ever raising and so corrupts a genuinely UTF-8 file silently.

## TASK.task_type

| Code         | Meaning            |
|--------------|--------------------|
| `TT_Task`    | Task dependent     |
| `TT_Mile`    | Start milestone    |
| `TT_FinMile` | Finish milestone   |
| `TT_LOE`     | Level of effort    |
| `TT_WBS`     | WBS summary        |
| `TT_Rsrc`    | Resource dependent |

## TASK.status_code

`TK_NotStart`, `TK_Active`, `TK_Complete`.

## Constraints

`cstr_type` / `cstr_date` hold the primary constraint, `cstr_type2` / `cstr_date2` the secondary.

| Code           | Meaning                                                     |
|----------------|-------------------------------------------------------------|
| `CS_MSO`       | Start on                                                     |
| `CS_MSOA`      | Start on or after                                            |
| `CS_MSOB`      | Start on or before                                           |
| `CS_MEO`       | Finish on                                                    |
| `CS_MEOA`      | Finish on or after                                           |
| `CS_MEOB`      | Finish on or before                                          |
| `CS_MANDSTART` | Mandatory start - hard, overrides logic, can go negative     |
| `CS_MANDFIN`   | Mandatory finish - hard, overrides logic, can go negative    |
| `CS_ALAP`      | As late as possible                                          |

`expect_end_date` is also a constraint in effect when `sched_use_expect_end_flag=Y`.

## Key TASK fields

`task_id`, `task_code`, `task_name`, `wbs_id`, `clndr_id`, `duration_type`, `complete_pct_type`, `phys_complete_pct`, `target_drtn_hr_cnt`, `remain_drtn_hr_cnt`, `act_start_date`, `act_end_date`, `early_start_date`, `early_end_date`, `late_start_date`, `late_end_date`, `restart_date`, `reend_date`, `rem_late_start_date`, `rem_late_end_date`, `target_start_date`, `target_end_date`, `total_float_hr_cnt`, `free_float_hr_cnt`, `suspend_date`, `resume_date`, `external_early_start_date`, `external_late_end_date`, `driving_path_flag`, `float_path`, `float_path_order`.

## TASKPRED

One row per relationship.

- `task_id` - the successor
- `pred_task_id` - the predecessor
- `proj_id`, `pred_proj_id` - if these differ the link is external: the predecessor is not in this file, and the successor's `external_early_start_date` / `external_late_end_date` stand in for it, per `sched_outer_depend_type`
- `pred_type` - `PR_FS`, `PR_SS`, `PR_FF`, `PR_SF`
- `lag_hr_cnt`

## CALENDAR

`clndr_id`, `clndr_name`, `clndr_type` (`CA_Base` global, `CA_Project` with `proj_id`, `CA_Rsrc` resource), `base_clndr_id`, `day_hr_cnt`, `week_hr_cnt`, `month_hr_cnt`, `year_hr_cnt`, `clndr_data`.

### clndr_data

P6's nested-bracket format, held in a single field:

```
(0||CalendarData()(
  (0||DaysOfWeek()(
    (0||1()())                                   Sunday, no shifts = non-working
    (0||2()( (0||0(s|08:00|f|16:00)())))         Monday 08:00-16:00
    ... 3..7 = Tue..Sat
  ))
  (0||VIEW(ShowTotal|N)())
  (0||Exceptions()(
    (0||0(d|37622)())                            non-working day (no shifts)
    (0||1(d|45000)( (0||0(s|08:00|f|12:00)())))  working exception with its own shifts
  ))
))
```

- Every node is `(<prefix>||<name>(<attributes>)(<children>))`. The prefix is always `0` in exports seen so far. Attributes are pipe-separated pairs: `s|08:00|f|16:00`, `d|37622`, `ShowTotal|N`.
- Day numbers 1-7 are Sunday to Saturday.
- Exception dates are Excel serials, day 0 = 1899-12-30 (Excel believes 1900 was a leap year). An exception with no shift children is a non-working day; one with shifts replaces that weekday's pattern for that date only.
- A day can hold several shifts.
- **The separator between nodes is not always a newline.** The Programme A export separates them with a pair of `0x7F` (DEL) bytes, which Python does not consider whitespace - `str.isspace()` returns False and `.strip()` leaves them in place. Other exports use ordinary line breaks, and some use neither. Tokenize on brackets, treating `0x7F` as whitespace, and never on lines.
- A line-oriented `%R` reader will also silently truncate these rows unless it accumulates continuation lines up to the next `%T` / `%F` / `%R` / `%E` marker.

## Other tables

| Table           | Fields that matter                                                                 |
|-----------------|------------------------------------------------------------------------------------|
| `PROJECT`       | `last_recalc_date` (the data date), `clndr_id` (default calendar), `scd_end_date`, `plan_end_date` (must finish by) |
| `SCHEDOPTIONS`  | Scheduling settings - see [p6-scheduling.md](p6-scheduling.md)                      |
| `PROJWBS`       | `wbs_id`, `parent_wbs_id`, `wbs_short_name`, `wbs_name`                             |
| `RSRC`, `TASKRSRC` | Resources - v2                                                                   |
