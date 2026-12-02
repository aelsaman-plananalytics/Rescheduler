# P6 scheduling behaviour to match

The scheduler does what P6's Schedule (F9) does, to the hour. Each item below is verified against a fixture's stored dates rather than taken on trust.

## Forward pass

- Runs from the data date (`PROJECT.last_recalc_date`). Unstarted work cannot start before it.
- In-progress activities schedule their remaining duration from the data date.

## Logic

- FS / SS / FF / SF, each with a lag.
- Lag is measured on the calendar named by `sched_calendar_on_relationship_lag`: predecessor, successor, 24-hour, or project default.
- Out-of-sequence progress follows the setting: **Retained Logic** (remaining work still waits on logic), **Progress Override** (logic ignored for progressed work), or **Actual Dates**.

## Activity types

- **Start milestones** sit at the start of a work period - 08:00 on an 08:00-16:00 calendar.
- **Finish milestones do not always sit at the end of one.** "Finish milestones are at 16:00" is the usual shorthand and it is wrong. A finish milestone sits where its driver puts it, and in Programme A the 44 unfinished ones break down as 25 at a shift end (driven by a predecessor's finish), 11 on a `CS_MEOA` constraint date that carries its own time of day, and 8 at the first working instant after the data date. A forward pass that rounds every finish milestone to a shift end moves 17 activities in that programme alone. Verified in `test_calendars_programme_a.py`.
- **LOE**: dates are driven by its predecessors and successors; it contributes no float to the network.
- **WBS summary**: spans the activities under its WBS node.

## Constraints

- Soft constraints bend early and late dates without breaking logic.
- Mandatory constraints override logic, and can therefore create negative float.
- ALAP schedules as late as free float allows.
- Primary and secondary constraints both apply, as does `expect_end_date` when `sched_use_expect_end_flag=Y`.

## Float and criticality

- Float type comes from `sched_float_type`: `FT_FF` finish float, `FT_SF` start float, or the smaller of the two.
- Critical comes from `critical_path_type`: total float at or below `critical_drtn_hr_cnt`, or longest path.
- Open ends take their late dates from the project end or must-finish-by date when `sched_use_project_end_date_for_float=Y`.
- Negative float is produced wherever P6 would produce it; it is never clamped at zero.

## Where the documentation is ambiguous

Write the test against the fixture's stored P6 values and let it decide, then record what it decided in [decisions.md](decisions.md).
