"""Regenerate the committed synthetic XER fixtures.

Run from backend/:  python scripts/make_synthetic_fixtures.py

These exist because the real programme cannot be committed (decisions.md #3)
and, more importantly, because it does not exercise everything the parser has
to survive. Programme A has one single-line calendar, no external links and tidy
column order. Someone else's export will not.

Logic here is deliberately lean on lags (decisions.md #7): one 8-hour lag,
present only so the lag column is read at all.
"""

from pathlib import Path

FIXTURES = Path(__file__).resolve().parent.parent / "tests" / "fixtures"


def table(name: str, fields: list[str], rows: list[list[str]]) -> str:
    out = ["%T\t" + name, "%F\t" + "\t".join(fields)]
    out += ["%R\t" + "\t".join(r) for r in rows]
    return "\n".join(out)


# A clndr_data value broken across physical lines, the way some P6 exports
# write it. The whole point of this fixture: a line-oriented reader keeps only
# the first fragment and produces a calendar with no exceptions and almost no
# work week, while still looking like a valid row.
MULTILINE_CLNDR_DATA = """(0||CalendarData()(
  (0||DaysOfWeek()(
    (0||1()())
    (0||2()( (0||0(s|08:00|f|16:00)())))
    (0||3()( (0||0(s|08:00|f|16:00)())))
    (0||4()( (0||0(s|08:00|f|16:00)())))
    (0||5()( (0||0(s|08:00|f|16:00)())))
    (0||6()( (0||0(s|08:00|f|16:00)())))
    (0||7()())
  ))
  (0||VIEW(ShowTotal|N)())
  (0||Exceptions()(
    (0||0(d|46388)())
    (0||1(d|46389)( (0||0(s|08:00|f|12:00)())))
  ))
))"""

SINGLE_LINE_CLNDR_DATA = (
    "(0||CalendarData()((0||DaysOfWeek()("
    "(0||1()())(0||2()( (0||0(s|08:00|f|16:00)())))"
    "(0||3()( (0||0(s|08:00|f|16:00)())))(0||4()( (0||0(s|08:00|f|16:00)())))"
    "(0||5()( (0||0(s|08:00|f|16:00)())))(0||6()( (0||0(s|08:00|f|16:00)())))"
    "(0||7()())))(0||Exceptions()())))"
)


def minimal() -> str:
    """A small complete programme: four activities, one external predecessor.

    TASK's columns are deliberately in an order no real export uses, so that a
    positional reader produces visibly wrong values rather than passing.
    """
    sections = [
        "ERMHDR\t22.12\t2026-12-02\tProject\tsynthetic\tsynthetic\t"
        "dbxDatabaseNoName\tProject Management\tGBP",
        table(
            "PROJECT",
            [
                "proj_id",
                "last_recalc_date",
                "clndr_id",
                "scd_end_date",
                "plan_end_date",
                "critical_path_type",
                "critical_drtn_hr_cnt",
            ],
            [["100", "2027-01-04 08:00", "900", "2027-02-12 16:00", "", "CT_TotFloat", "0"]],
        ),
        # Scheduling options live here and nowhere else, as in the real export.
        table(
            "SCHEDOPTIONS",
            [
                "schedoptions_id",
                "proj_id",
                "sched_retained_logic",
                "sched_progress_override",
                "sched_calendar_on_relationship_lag",
                "sched_float_type",
                "sched_use_expect_end_flag",
                "sched_use_project_end_date_for_float",
                "sched_open_critical_flag",
                "sched_outer_depend_type",
                "sched_lag_early_start_flag",
                "enable_multiple_longest_path_calc",
            ],
            [["1", "100", "Y", "N", "rcal_Predecessor", "FT_FF", "Y", "Y", "N", "SD_Both", "Y", "N"]],
        ),
        table(
            "CALENDAR",
            [
                "clndr_id",
                "clndr_name",
                "clndr_type",
                "base_clndr_id",
                "proj_id",
                "day_hr_cnt",
                "week_hr_cnt",
                "month_hr_cnt",
                "year_hr_cnt",
                "clndr_data",
            ],
            [
                [
                    "900",
                    "Synthetic 5-day",
                    "CA_Base",
                    "",
                    "",
                    "8",
                    "40",
                    "172",
                    "2000",
                    MULTILINE_CLNDR_DATA,
                ],
                [
                    "901",
                    "Synthetic 6-day",
                    "CA_Base",
                    "",
                    "",
                    "8",
                    "48",
                    "208",
                    "2400",
                    SINGLE_LINE_CLNDR_DATA,
                ],
            ],
        ),
        table(
            "PROJWBS",
            ["wbs_id", "proj_id", "parent_wbs_id", "wbs_short_name", "wbs_name"],
            [
                ["10", "100", "", "SYN", "Synthetic Programme"],
                ["11", "100", "10", "ENA", "Enabling Works"],
            ],
        ),
        # Column order here is scrambled on purpose.
        table(
            "TASK",
            [
                "status_code",
                "task_name",
                "task_id",
                "clndr_id",
                "target_drtn_hr_cnt",
                "task_code",
                "wbs_id",
                "task_type",
                "remain_drtn_hr_cnt",
                "proj_id",
                "act_start_date",
                "act_end_date",
                "early_start_date",
                "early_end_date",
                "late_start_date",
                "late_end_date",
                "total_float_hr_cnt",
                "free_float_hr_cnt",
                "cstr_type",
                "cstr_date",
                "duration_type",
                "complete_pct_type",
                "phys_complete_pct",
                "driving_path_flag",
                "external_early_start_date",
            ],
            [
                [
                    "TK_Complete", "Site setup complete", "1", "900", "0", "SYN-100", "11",
                    "TT_Mile", "0", "100", "2026-12-28 08:00", "2026-12-28 08:00",
                    "2026-12-28 08:00", "2026-12-28 08:00", "", "", "", "",
                    "", "", "DT_FixedDrtn", "CP_Drtn", "100", "Y", "",
                ],
                [
                    "TK_Active", "Enabling works", "2", "900", "80", "SYN-110", "11",
                    "TT_Task", "40", "100", "2026-12-29 08:00", "",
                    "2027-01-04 08:00", "2027-01-08 16:00", "2027-01-04 08:00",
                    "2027-01-08 16:00", "0", "0", "", "", "DT_FixedDUR2", "CP_Drtn", "50", "Y", "",
                ],
                [
                    "TK_NotStart", "Foundations", "3", "900", "160", "SYN-120", "11",
                    "TT_Task", "160", "100", "", "",
                    "2027-01-11 08:00", "2027-01-29 16:00", "2027-01-11 08:00",
                    "2027-01-29 16:00", "0", "0", "CS_MSOA", "2027-01-11 08:00",
                    "DT_FixedDUR2", "CP_Drtn", "0", "Y", "2027-01-06 08:00",
                ],
                [
                    "TK_NotStart", "Enabling works complete", "4", "901", "0", "SYN-130", "10",
                    "TT_FinMile", "0", "100", "", "",
                    "2027-02-12 16:00", "2027-02-12 16:00", "2027-02-12 16:00",
                    "2027-02-12 16:00", "0", "0", "", "", "DT_FixedDrtn", "CP_Drtn", "0", "Y", "",
                ],
            ],
        ),
        table(
            "TASKPRED",
            [
                "task_pred_id",
                "task_id",
                "pred_task_id",
                "proj_id",
                "pred_proj_id",
                "pred_type",
                "lag_hr_cnt",
            ],
            [
                ["1", "2", "1", "100", "100", "PR_FS", "0"],
                ["2", "3", "2", "100", "100", "PR_FS", "8"],
                ["3", "4", "3", "100", "100", "PR_FS", "0"],
                # External: the predecessor lives in project 200 and is absent
                # from this file. The link is still a real constraint.
                ["4", "3", "9001", "100", "200", "PR_FS", "0"],
                # Successor not in this file - nothing can be done with it.
                ["5", "9999", "1", "100", "100", "PR_FS", "0"],
            ],
        ),
        "%E",
    ]
    return "\n".join(sections) + "\n"


def cp1252() -> bytes:
    """The same shape, minimal, written in Windows-1252 with a raw 0xA3 byte.

    The real Programme A export is cp1252, so this is not a hypothetical: a parser
    hardcoded to UTF-8 raises on the first read of both files.
    """
    text = "\n".join(
        [
            "ERMHDR\t22.12\t2026-12-02\tProject\tsynthetic\tsynthetic\t"
            "dbxDatabaseNoName\tProject Management\tGBP",
            table(
                "PROJECT",
                ["proj_id", "last_recalc_date", "clndr_id"],
                [["100", "2027-01-04 08:00", "900"]],
            ),
            table(
                "TASK",
                ["task_id", "task_code", "task_name", "task_type", "status_code"],
                [["1", "SYN-100", "Pay £500 retention", "TT_Task", "TK_NotStart"]],
            ),
            "%E",
        ]
    )
    return text.encode("cp1252") + b"\n"


def main() -> None:
    FIXTURES.mkdir(parents=True, exist_ok=True)
    (FIXTURES / "sample_minimal.xer").write_bytes(minimal().encode("utf-8"))
    (FIXTURES / "sample_cp1252.xer").write_bytes(cp1252())
    for path in sorted(FIXTURES.glob("*.xer")):
        print(f"{path.name:24s} {path.stat().st_size:>6} bytes")


if __name__ == "__main__":
    main()
