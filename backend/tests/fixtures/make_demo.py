"""Builds demo_programme.xer: an invented programme shaped like a real one.

The repository is public, so no real programme can live in it. The tests that
used to run against one (and skipped when it was absent) run against this
instead. It is built to have the features that made the real one worth testing
against:

- several hundred activities in a WBS tree three levels deep,
- all four relationship types, with a few positive lags,
- work finished, in progress and not started, including links where a
  successor started before its predecessor finished (retained logic),
- start-on-or-after and finish-on-or-after constraints, one secondary
  finish-on-or-before, and two as-late-as-possible activities,
- a five-day calendar carrying every UK bank holiday from 2003 to 2036, and a
  second, six-day calendar of two shifts a day,
- a cp1252 encoding (the task names carry an e-acute), as real P6 exports often
  do.

**What it cannot be is evidence about P6.** The early dates, late dates, floats
and critical flags written into it are this tool's own answers, computed when
the file was built. So tests that compare the scheduler against "the stored
P6 dates" in this file are regression tests: they catch the engine changing its
answer, not the engine disagreeing with P6. Checking against P6 itself needs a
real export, kept out of the repository - see conftest.py's `p6_xer`.

Deterministic: the same seed gives byte-identical output. Run from backend/:

    python tests/fixtures/make_demo.py

and commit the result. Re-run it only on purpose, after a change to the
scheduler that is meant to change its answers - and then say so in the commit.
"""

import random
import sys
from dataclasses import replace
from datetime import date, datetime, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))

from app.engine.calendars import build_work_calendars  # noqa: E402
from app.engine.scheduler import schedule  # noqa: E402
from app.parsing import parse_programme  # noqa: E402

OUT = HERE / "demo_programme.xer"
SEED = 20270301
PROJECT_START = datetime(2026, 3, 2, 0, 0)
DATA_DATE = datetime(2027, 3, 1, 0, 0)
PROJ_ID = "4100"
MAIN_CAL, SHIFT_CAL = "5100", "5200"


# -- calendars --------------------------------------------------------------


def _easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7  # noqa: E741
    m = (a + 11 * h + 22 * l) // 451
    month = (h + l - 7 * m + 114) // 31
    day = ((h + l - 7 * m + 114) % 31) + 1
    return date(year, month, day)


def _first(year: int, month: int, weekday: int) -> date:
    d = date(year, month, 1)
    return d + timedelta(days=(weekday - d.weekday()) % 7)


def _last(year: int, month: int, weekday: int) -> date:
    d = date(year, month + 1, 1) - timedelta(days=1)
    return d - timedelta(days=(d.weekday() - weekday) % 7)


def _substitute(d: date, taken: set[date]) -> date:
    while d.weekday() >= 5 or d in taken:
        d += timedelta(days=1)
    return d


def bank_holidays(first: int, last: int) -> list[date]:
    """England and Wales, by rule, with weekend substitutes."""
    days: set[date] = set()
    for year in range(first, last + 1):
        easter = _easter(year)
        fixed = [
            easter - timedelta(days=2),
            easter + timedelta(days=1),
            _first(year, 5, 0),
            _last(year, 5, 0),
            _last(year, 8, 0),
        ]
        days.update(fixed)
        days.add(_substitute(date(year, 1, 1), days))
        christmas = _substitute(date(year, 12, 25), days)
        days.add(christmas)
        days.add(_substitute(date(year, 12, 26), days))
    return sorted(d for d in days if d.year <= last)


def _serial(d: date) -> int:
    return (d - date(1899, 12, 30)).days


def _week(shifts_by_day: dict[int, str]) -> str:
    # P6 numbers days 1-7 from Sunday.
    return "".join(
        f"(0||{n}()({shifts_by_day.get(n, '')}))" for n in range(1, 8)
    )


def _clndr_data(week: str, holidays: list[date]) -> str:
    exceptions = "".join(f"(0||{i}(d|{_serial(d)})())" for i, d in enumerate(holidays))
    return (
        "(0||CalendarData()((0||DaysOfWeek()("
        + week
        + "))(0||VIEW(ShowTotal|N)())(0||Exceptions()("
        + exceptions
        + "))))"
    )


DAY_SHIFT = "(0||0(s|08:00|f|16:00)())"
TWO_SHIFTS = "(0||0(s|07:00|f|12:00)())(0||1(s|13:00|f|17:00)())"
HOLIDAYS = bank_holidays(2003, 2036)

CALENDARS = [
    {
        "clndr_id": MAIN_CAL,
        "clndr_name": "Demo 5-day",
        "clndr_type": "CA_Base",
        "base_clndr_id": "",
        "proj_id": "",
        "day_hr_cnt": "8",
        "week_hr_cnt": "40",
        "month_hr_cnt": "172",
        "year_hr_cnt": "2000",
        "clndr_data": _clndr_data(_week({n: DAY_SHIFT for n in range(2, 7)}), HOLIDAYS),
    },
    {
        "clndr_id": SHIFT_CAL,
        "clndr_name": "Demo 6-day two shifts",
        "clndr_type": "CA_Project",
        "base_clndr_id": "",
        "proj_id": PROJ_ID,
        "day_hr_cnt": "9",
        "week_hr_cnt": "54",
        "month_hr_cnt": "234",
        "year_hr_cnt": "2700",
        "clndr_data": _clndr_data(
            _week({n: TWO_SHIFTS for n in range(2, 8)}),
            [d for d in HOLIDAYS if d.month == 12 and d.day in (25, 26, 27, 28)],
        ),
    },
]


# -- the network ------------------------------------------------------------

AREAS = [
    ("ENA", "Enabling works"),
    ("SUB", "Substructure"),
    ("FRM", "Frame"),
    ("ENV", "Envelope"),
    ("MEP", "Services installation"),
    ("FIT", "Fit-out and finishes"),
    ("EXT", "External works"),
]
STAGES = ["Design", "Procurement", "Construction", "Commissioning"]
WORDS = [
    "Survey", "Review", "Approve", "Install", "Erect", "Fix", "Test", "Pour",
    "Excavate", "Deliver", "Inspect", "Prepare", "Connect", "Seal", "Finish",
]


def build(seed: int = SEED):
    rng = random.Random(seed)
    wbs = [{"wbs_id": "6000", "parent_wbs_id": "", "wbs_short_name": "DEMO", "wbs_name": "Demo Programme"}]
    tasks: list[dict] = []
    links: list[tuple[int, int, str, float]] = []  # (pred index, succ index, type, lag)

    def add(name, wbs_id, kind="TT_Task", hours=None, cal=MAIN_CAL):
        index = len(tasks)
        if hours is None:
            hours = 0.0 if kind in ("TT_Mile", "TT_FinMile") else rng.choice([8, 16, 24, 40, 40, 80, 120]) * 1.0
        tasks.append(
            {
                "index": index,
                "task_id": str(70000 + index),
                "task_code": f"DM-{1000 + index * 10}",
                "task_name": name,
                "wbs_id": wbs_id,
                "task_type": kind,
                "hours": hours,
                "clndr_id": cal,
                "cstr_type": "",
                "cstr_date": None,
                "cstr_type2": "",
                "cstr_date2": None,
            }
        )
        return index

    start = add("Project start", "6000", "TT_Mile")
    area_ends = []
    previous_area_end = None
    for a, (short, name) in enumerate(AREAS):
        area_id = str(6100 + a * 10)
        wbs.append({"wbs_id": area_id, "parent_wbs_id": "6000", "wbs_short_name": short, "wbs_name": name})
        stage_ends = []
        previous_stage_end = None
        for s, stage in enumerate(STAGES):
            stage_id = str(int(area_id) + s + 1)
            wbs.append(
                {"wbs_id": stage_id, "parent_wbs_id": area_id, "wbs_short_name": f"{short}.{s + 1}", "wbs_name": f"{name} - {stage}"}
            )
            cal = SHIFT_CAL if stage == "Construction" and a % 3 == 2 else MAIN_CAL
            chain = []
            for n in range(rng.randint(8, 14)):
                chain.append(add(f"{rng.choice(WORDS)} {name.lower()} {stage.lower()} {n + 1} (é)", stage_id, cal=cal))
            # Mostly sequential, with some work in parallel.
            for p, q in zip(chain, chain[1:]):
                links.append((p, q, rng.choice(["PR_FS"] * 6 + ["PR_SS", "PR_FF"]), 0.0))
            for _ in range(len(chain) // 3):
                p, q = sorted(rng.sample(chain, 2))
                if q - p > 1:
                    links.append((p, q, "PR_FS", 0.0))
            first = chain[0]
            if previous_stage_end is not None:
                links.append((previous_stage_end, first, "PR_FS", rng.choice([0.0, 0.0, 8.0])))
            elif previous_area_end is not None:
                links.append((previous_area_end, first, "PR_SS", rng.choice([40.0, 80.0, 120.0])))
            else:
                links.append((start, first, "PR_FS", 0.0))
            end = add(f"{name} - {stage} complete", stage_id, "TT_FinMile")
            links.append((chain[-1], end, "PR_FF", 0.0))
            links.append((chain[-2], end, "PR_FS", 0.0))
            stage_ends.append(end)
            previous_stage_end = end
        area_end = add(f"{name} complete", area_id, "TT_FinMile")
        for e in stage_ends[-2:]:
            links.append((e, area_end, "PR_FS", 0.0))
        area_ends.append(area_end)
        previous_area_end = stage_ends[1]

    # Cross-area logic, always from earlier to later activities, so no loops.
    work = [t["index"] for t in tasks if t["task_type"] == "TT_Task"]
    for _ in range(60):
        p, q = sorted(rng.sample(work, 2))
        if q - p > 15:
            kind = rng.choice(["PR_FS", "PR_FS", "PR_SS", "PR_FF", "PR_SF"])
            lag = rng.choice([0.0] * 8 + [8.0, 16.0, 40.0])
            links.append((p, q, kind, lag))

    completion = add("Practical completion", "6000", "TT_FinMile")
    for e in area_ends:
        links.append((e, completion, "PR_FS", 0.0))

    seen, unique = set(), []
    for p, q, kind, lag in links:
        if (p, q, kind) not in seen:
            seen.add((p, q, kind))
            unique.append((p, q, kind, lag))
    return wbs, tasks, unique


# -- writing XER ------------------------------------------------------------


def _dt(value: datetime | None) -> str:
    return value.strftime("%Y-%m-%d %H:%M") if value else ""


def _hours(value: float | None) -> str:
    if value is None:
        return ""
    return str(int(value)) if float(value).is_integer() else f"{value:.2f}"


def _table(name: str, fields: list[str], rows: list[dict]) -> list[str]:
    out = [f"%T\t{name}", "%F\t" + "\t".join(fields)]
    for row in rows:
        out.append("%R\t" + "\t".join(str(row.get(f, "")) for f in fields))
    return out


TASK_FIELDS = [
    "task_id", "proj_id", "wbs_id", "clndr_id", "task_code", "task_name", "task_type",
    "status_code", "duration_type", "complete_pct_type", "phys_complete_pct",
    "target_drtn_hr_cnt", "remain_drtn_hr_cnt", "act_start_date", "act_end_date",
    "target_start_date", "target_end_date", "early_start_date", "early_end_date",
    "late_start_date", "late_end_date", "total_float_hr_cnt", "free_float_hr_cnt",
    "driving_path_flag", "cstr_type", "cstr_date", "cstr_type2", "cstr_date2",
    "expect_end_date", "suspend_date", "resume_date", "external_early_start_date",
    "external_late_end_date",
]


def render(wbs, tasks, links, data_date, results=None, finish=None) -> str:
    results = results or {}
    lines = [
        "ERMHDR\t22.12\t2027-03-01\tProject\tdemo\tdemo\tdbxDatabaseNoName\tProject Management\tGBP",
    ]
    lines += _table("CURRTYPE", ["curr_id", "curr_short_name", "curr_symbol"], [{"curr_id": 1, "curr_short_name": "GBP", "curr_symbol": "£"}])
    lines += _table(
        "PROJECT",
        ["proj_id", "proj_short_name", "last_recalc_date", "clndr_id", "scd_end_date", "plan_end_date", "critical_path_type", "critical_drtn_hr_cnt", "sched_wbs_heir_type"],
        [{
            "proj_id": PROJ_ID, "proj_short_name": "DEMO", "last_recalc_date": _dt(data_date),
            "clndr_id": MAIN_CAL, "scd_end_date": _dt(finish), "plan_end_date": "",
            "critical_path_type": "CT_TotFloat", "critical_drtn_hr_cnt": "0", "sched_wbs_heir_type": "SH_None",
        }],
    )
    lines += _table(
        "SCHEDOPTIONS",
        ["schedoptions_id", "proj_id", "sched_retained_logic", "sched_progress_override", "sched_calendar_on_relationship_lag", "sched_float_type", "sched_use_expect_end_flag", "sched_use_project_end_date_for_float", "sched_open_critical_flag", "sched_outer_depend_type", "sched_lag_early_start_flag", "enable_multiple_longest_path_calc"],
        [{
            "schedoptions_id": 1, "proj_id": PROJ_ID, "sched_retained_logic": "Y", "sched_progress_override": "N",
            "sched_calendar_on_relationship_lag": "rcal_Predecessor", "sched_float_type": "FT_FF",
            "sched_use_expect_end_flag": "Y", "sched_use_project_end_date_for_float": "Y",
            "sched_open_critical_flag": "N", "sched_outer_depend_type": "SD_Both",
            "sched_lag_early_start_flag": "Y", "enable_multiple_longest_path_calc": "N",
        }],
    )
    lines += _table("CALENDAR", list(CALENDARS[0].keys()), CALENDARS)
    lines += _table("PROJWBS", ["wbs_id", "proj_id", "parent_wbs_id", "wbs_short_name", "wbs_name"], [{**w, "proj_id": PROJ_ID} for w in wbs])

    rows = []
    for t in tasks:
        r = results.get(t["task_id"], {})
        rows.append({
            "task_id": t["task_id"], "proj_id": PROJ_ID, "wbs_id": t["wbs_id"], "clndr_id": t["clndr_id"],
            "task_code": t["task_code"], "task_name": t["task_name"], "task_type": t["task_type"],
            "status_code": t.get("status", "TK_NotStart"), "duration_type": "DT_FixedDrtn",
            "complete_pct_type": "CP_Drtn", "phys_complete_pct": "0",
            "target_drtn_hr_cnt": _hours(t["hours"]), "remain_drtn_hr_cnt": _hours(t.get("remaining", t["hours"])),
            "act_start_date": _dt(t.get("act_start")), "act_end_date": _dt(t.get("act_end")),
            "early_start_date": _dt(r.get("es")), "early_end_date": _dt(r.get("ef")),
            "late_start_date": _dt(r.get("ls")), "late_end_date": _dt(r.get("lf")),
            "total_float_hr_cnt": _hours(r.get("tf")), "free_float_hr_cnt": _hours(r.get("ff")),
            "driving_path_flag": ("Y" if r.get("critical") else "N") if r else "",
            "cstr_type": t["cstr_type"], "cstr_date": _dt(t["cstr_date"]),
            "cstr_type2": t["cstr_type2"], "cstr_date2": _dt(t["cstr_date2"]),
        })
    lines += _table("TASK", TASK_FIELDS, rows)
    by_index = {t["index"]: t for t in tasks}
    lines += _table(
        "TASKPRED",
        ["task_pred_id", "task_id", "pred_task_id", "proj_id", "pred_proj_id", "pred_type", "lag_hr_cnt"],
        [
            {
                "task_pred_id": 90000 + n, "task_id": by_index[q]["task_id"], "pred_task_id": by_index[p]["task_id"],
                "proj_id": PROJ_ID, "pred_proj_id": PROJ_ID, "pred_type": kind, "lag_hr_cnt": _hours(lag),
            }
            for n, (p, q, kind, lag) in enumerate(links)
        ],
    )
    lines += _table(
        "UDFTYPE", ["udf_type_id", "table_name", "udf_type_name", "udf_type_label"],
        [{"udf_type_id": 1, "table_name": "TASK", "udf_type_name": "user_field_1", "udf_type_label": "Package"}],
    )
    lines += _table(
        "UDFVALUE", ["udf_type_id", "fk_id", "proj_id", "udf_text"],
        [{"udf_type_id": 1, "fk_id": t["task_id"], "proj_id": PROJ_ID, "udf_text": t["wbs_id"]} for t in tasks[:40]],
    )
    lines.append("%E")
    return "\r\n".join(lines) + "\r\n"


def _parse(text: str):
    return parse_programme(text.encode("cp1252"))


def main() -> None:
    rng = random.Random(SEED + 1)
    wbs, tasks, links = build()
    cal = build_work_calendars({c["clndr_id"]: _parse(render(wbs, tasks, links, PROJECT_START)).calendars[c["clndr_id"]] for c in CALENDARS})

    # 1. The plan, from the project start, with nothing done yet.
    plan = schedule(_parse(render(wbs, tasks, links, PROJECT_START)))

    # 2. Constraints, set on work that will still be to do at the data date,
    #    later than where logic puts it so that they hold.
    later = [t for t in tasks if plan[t["task_id"]].early_start and plan[t["task_id"]].early_start > DATA_DATE + timedelta(days=30)]
    for t in rng.sample([t for t in later if t["task_type"] == "TT_Task"], 16):
        c = cal[t["clndr_id"]]
        t["cstr_type"] = "CS_MSOA"
        t["cstr_date"] = c.add_work_hours(plan[t["task_id"]].early_start, rng.choice([16, 40, 80]))
    for t in rng.sample([t for t in later if t["task_type"] == "TT_FinMile" and t["task_code"] != tasks[-1]["task_code"]], 11):
        finish = plan[t["task_id"]].early_finish
        when = cal[MAIN_CAL].add_work_hours(finish, rng.choice([40, 80]))
        # Half at the shift end, half at 17:00 - a time P6 writes and then
        # moves to the next working morning.
        t["cstr_type"] = "CS_MEOA"
        t["cstr_date"] = when if rng.random() < 0.5 else when.replace(hour=17)
    target = rng.choice([t for t in later if t["task_type"] == "TT_Task" and not t["cstr_type"]])
    target["cstr_type2"] = "CS_MEOB"
    target["cstr_date2"] = cal[target["clndr_id"]].add_work_hours(plan[target["task_id"]].early_finish, 200)
    for t in rng.sample([t for t in later if t["task_type"] == "TT_Task" and not t["cstr_type"]], 2):
        t["cstr_type"] = "CS_ALAP"

    plan = schedule(_parse(render(wbs, tasks, links, PROJECT_START)))

    # 3. Progress at the data date: what the plan finished is done, what it
    #    was part-way through is in progress, with some of it running late.
    for t in tasks:
        s = plan[t["task_id"]]
        c = cal[t["clndr_id"]]
        if s.early_finish and s.early_finish <= DATA_DATE:
            t["status"] = "TK_Complete"
            t["act_start"], t["act_end"] = s.early_start, s.early_finish
            t["remaining"] = 0.0
            t["cstr_type"], t["cstr_date"] = "", None
        elif s.early_start and s.early_start < DATA_DATE and t["task_type"] == "TT_Task":
            t["status"] = "TK_Active"
            t["act_start"] = s.early_start
            left = c.work_hours_between(DATA_DATE, s.early_finish)
            t["remaining"] = left + rng.choice([0, 0, 8, 16, 40])
            t["cstr_type"], t["cstr_date"] = "", None

    # Work that got going early, ahead of the plan - as real sites do. Some of
    # it starts before its predecessors finish, which is retained logic.
    soon = [
        t for t in tasks
        if t["task_type"] == "TT_Task" and "status" not in t and not t["cstr_type"]
        and plan[t["task_id"]].early_start < DATA_DATE + timedelta(days=90)
    ]
    for t in rng.sample(soon, min(18, len(soon))):
        c = cal[t["clndr_id"]]
        t["status"] = "TK_Active"
        t["act_start"] = c.add_work_hours(c.next_working_start(DATA_DATE), -rng.choice([8, 16, 24, 40]))
        t["remaining"] = max(8.0, t["hours"] - rng.choice([0, 8, 16]))

    # 4. Three links where the successor has started before its predecessor
    #    finished: the retained-logic case. Earlier to later, so no loops.
    active = [t for t in tasks if t.get("status") == "TK_Active"]
    open_work = [t for t in tasks if t.get("status") != "TK_Complete" and t["task_type"] == "TT_Task"]
    existing = {(p, q) for p, q, _, _ in links}
    added = 0
    for succ in rng.sample(active, len(active)):
        preds = [p for p in open_work if p["index"] < succ["index"] and (p["index"], succ["index"]) not in existing and p is not succ]
        if preds and added < 3:
            pred = rng.choice(preds)
            links.append((pred["index"], succ["index"], "PR_FS", 0.0))
            existing.add((pred["index"], succ["index"]))
            added += 1

    # 5. Schedule it as P6 would at the data date, and write the answers in.
    programme = _parse(render(wbs, tasks, links, DATA_DATE))
    result = schedule(programme)
    answers = {}
    for t in tasks:
        if t.get("status") == "TK_Complete":
            continue
        s = result[t["task_id"]]
        answers[t["task_id"]] = {
            "es": s.early_start, "ef": s.early_finish, "ls": s.late_start, "lf": s.late_finish,
            "tf": s.total_float, "ff": s.free_float, "critical": s.is_critical,
        }
    text = render(wbs, tasks, links, DATA_DATE, answers, result.project_finish)
    OUT.write_bytes(text.encode("cp1252"))
    print(f"wrote {OUT.name}: {len(tasks)} activities, {len(links)} relationships, finish {result.project_finish}")


if __name__ == "__main__":
    main()
