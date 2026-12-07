"""What this tool cannot tell you about a given programme.

The engine reproduces P6 exactly on programmes shaped like the one it was
built against. It does not cover every programme, and the defect that matters
is not the missing coverage - it is that a schedule which is wrong looks
exactly like one that is right. A planner has no way to tell from the output
that their suspended activities never had the gap taken out of the work
that remained.

So every import is checked against what is actually implemented, and anything
the tool would get wrong or has never verified is said plainly, before the
dates are read rather than after.

Two severities, and the difference is real:

- `unsupported` - not implemented. The numbers will be wrong.
- `unverified` - implemented, but never checked against P6's own output,
  because the fixture contains no instance of it. Probably right. Not proven.

Everything in `unverified` moves to proven the day a programme using it can be
compared against P6, which is why each one names what it needs.
"""

from dataclasses import dataclass

from app.parsing.model import Programme

__all__ = ["Limitation", "check_support", "UNSUPPORTED", "UNVERIFIED"]

UNSUPPORTED = "unsupported"
UNVERIFIED = "unverified"

_LAG_CALENDARS = (
    "rcal_Predecessor",
    "rcal_Successor",
    "rcal_24Hour",
    "rcal_Project",
)
_CRITICALITY = ("CT_TotFloat", "CT_LongestPath")


@dataclass(frozen=True)
class Limitation:
    code: str
    severity: str
    message: str
    count: int = 0

    @property
    def is_blocking(self) -> bool:
        return self.severity == UNSUPPORTED


def check_support(programme: Programme) -> list[Limitation]:
    """Everything about this programme the tool cannot do or has not proved.

    An empty list means the programme is entirely within what has been
    validated against P6 to the hour.
    """
    found: list[Limitation] = []
    activities = list(programme.activities.values())
    options = programme.schedule_options

    found += _activity_types(activities)
    found += _constraints(activities)
    found += _progress(activities, options)
    found += _options(programme, options)
    found += _shape(programme, activities)

    order = {UNSUPPORTED: 0, UNVERIFIED: 1}
    return sorted(found, key=lambda limit: (order[limit.severity], limit.code))


def _count(activities, predicate) -> int:
    return sum(1 for a in activities if predicate(a))


def _plural(n: int, singular: str, plural: str | None = None) -> str:
    """"1 activity" / "2 activities".

    These messages are the whole product of this check - they are what stands
    between a planner and a wrong schedule they cannot see - so they should
    read like someone wrote them.
    """
    return f"{n} {singular if n == 1 else (plural or singular + 's')}"


def _activity_types(activities) -> list[Limitation]:
    found = []
    # Level of effort and WBS summary activities are spanned now, and on the
    # one programme that has any - twelve and six of them - every early date,
    # late date, total float and free float matches P6. So the caveat is no
    # longer that they are wrong; it is that every one of those eighteen was
    # unstarted, and a span over work that has already begun is a path the
    # code takes and nothing has measured.
    started = _count(
        activities,
        lambda a: a.task_type in ("TT_LOE", "TT_WBS") and a.is_started,
    )
    if started:
        found.append(
            Limitation(
                "spanning_with_actuals",
                UNVERIFIED,
                f"{_plural(started, 'level-of-effort or WBS summary activity has', 'level-of-effort or WBS summary activities have')} "
                "started. Their recorded actual dates are kept and the rest of the "
                "span is read off their neighbours, but every one of these measured "
                "against P6 so far was still to start, so this case is unproven.",
                started,
            )
        )
    rsrc = _count(activities, lambda a: a.task_type == "TT_Rsrc")
    if rsrc:
        found.append(
            Limitation(
                "resource_dependent",
                UNVERIFIED,
                f"{_plural(rsrc, 'resource-dependent activity is', 'resource-dependent activities are')} "
                "scheduled on its own calendar rather than its resources'. Needs a "
                "programme with resource calendars to check.",
                rsrc,
            )
        )
    return found


def _constraints(activities) -> list[Limitation]:
    found = []
    # As-late-as-possible is implemented: the activity slides forward until
    # its free float is gone. 363 of them in one programme match P6 on their
    # early dates and on free float, to the minute. What that programme does
    # not contain is an as-late-as-possible activity that has already started,
    # and a slide over work in progress is a path the code declines to take.
    started_alap = _count(
        activities,
        lambda a: "CS_ALAP" in (a.cstr_type or "", a.cstr_type2 or "") and a.is_started,
    )
    if started_alap:
        found.append(
            Limitation(
                "alap_in_progress",
                UNVERIFIED,
                f"{_plural(started_alap, 'as-late-as-possible activity has', 'as-late-as-possible activities have')} "
                "started. These are left where their remaining logic puts them rather "
                "than slid forward, because every one measured against P6 so far was "
                "still to start.",
                started_alap,
            )
        )
    mandatory = _count(
        activities,
        lambda a: {a.cstr_type, a.cstr_type2} & {"CS_MANDSTART", "CS_MANDFIN"},
    )
    if mandatory:
        found.append(
            Limitation(
                "mandatory_constraints",
                UNVERIFIED,
                f"{_plural(mandatory, 'activity carries', 'activities carry')} a mandatory "
                "constraint. These override logic and can produce negative float; the "
                "behaviour is implemented and unit-tested but has never been compared "
                "against P6.",
                mandatory,
            )
        )
    return found


def _progress(activities, options) -> list[Limitation]:
    found = []
    # The flag alone is inert: Programme A sets sched_use_expect_end_flag=Y and no
    # activity carries an expected finish, so there is nothing for it to act on
    # and nothing to warn about. Only the dates matter.
    #
    # The caveat here is unusually narrow, and the narrowness is the point. A
    # programme as exported reproduces exactly: P6 rewrites each activity's
    # remaining duration from the span its own dates produced, so the file
    # already agrees with itself, and 74 of these in one programme match on
    # every date and both floats. What has never been compared against P6 is
    # the answer after something moves - the case this tool exists for.
    expected = _count(activities, lambda a: a.expect_end_date is not None)
    if expected and options.use_expect_end:
        found.append(
            Limitation(
                "expected_finish",
                UNVERIFIED,
                f"{_plural(expected, 'activity carries', 'activities carry')} an expected "
                "finish date. The programme as it stands reproduces P6 exactly; once a "
                "change moves one of these activities the remaining work is resized to "
                "keep the stated finish, which is what P6 documents but has never been "
                "checked against it.",
                expected,
            )
        )
    suspended = _count(activities, lambda a: a.suspend_date or a.resume_date)
    if suspended:
        found.append(
            Limitation(
                "suspend_resume",
                UNSUPPORTED,
                f"{_plural(suspended, 'activity is', 'activities are')} suspended and resumed. "
                "The gap is not taken out of the remaining work, so they will finish "
                "too early.",
                suspended,
            )
        )
    if not options.retained_logic and not options.progress_override:
        found.append(
            Limitation(
                "actual_dates_mode",
                UNSUPPORTED,
                "This programme schedules out-of-sequence progress by actual dates. "
                "Only retained logic and progress override are implemented, and "
                "retained logic will be used instead.",
            )
        )
    return found


def _options(programme, options) -> list[Limitation]:
    found = []
    # sched_lag_early_start_flag is deliberately not checked. Programme A sets it to Y
    # and carries five SS links whose predecessor has started and whose lag runs
    # to 232 hours, and the pass reproduces P6 on all 243 activities while
    # driving those links from the predecessor's *actual* start. Measuring from
    # the early start instead puts 15 activities wrong. So whatever the flag
    # governs, the behaviour it could plausibly govern is already verified, and
    # warning about it would be warning about working code. See decisions 28.
    if options.open_critical:
        found.append(
            Limitation(
                "open_ends_critical",
                UNSUPPORTED,
                "Open-ended activities are set to count as critical. That setting is "
                "ignored, so the critical path may be smaller than P6 shows.",
            )
        )
    if options.enable_multiple_longest_path_calc:
        found.append(
            Limitation(
                "multiple_float_paths",
                UNSUPPORTED,
                "Multiple float paths are not calculated. Only the single longest "
                "path or total float criticality is available.",
            )
        )
    if options.float_type == "FT_SF":
        found.append(
            Limitation(
                "start_float",
                UNVERIFIED,
                "Float is measured from the start dates. Implemented, but the "
                "fixture uses finish float, so this has never been checked.",
            )
        )
    lag_calendar = options.calendar_on_relationship_lag
    if lag_calendar not in _LAG_CALENDARS:
        found.append(
            Limitation(
                "lag_calendar_unknown",
                UNSUPPORTED,
                f"Lag is set to be measured on {lag_calendar}, which this tool "
                "does not recognise. It will fall back to the predecessor's "
                "calendar, so lags may be out.",
            )
        )
    elif lag_calendar != "rcal_Predecessor":
        found.append(
            Limitation(
                "lag_calendar",
                UNVERIFIED,
                f"Lag is measured on {lag_calendar}. Implemented, but the "
                "fixture measures lag on the predecessor's calendar, so this "
                "path has never been checked.",
            )
        )
    critical_by = programme.project.critical_path_type
    if critical_by and critical_by not in _CRITICALITY:
        found.append(
            Limitation(
                "criticality_unknown",
                UNSUPPORTED,
                f"Criticality is set to {critical_by}, which this tool does not "
                "recognise. Total float will be used instead, so the critical "
                "path may not be the one P6 shows.",
            )
        )
    if critical_by == "CT_LongestPath":
        found.append(
            Limitation(
                "longest_path",
                UNVERIFIED,
                "Criticality comes from the longest path. Implemented, but the "
                "fixture uses total float, where the two happen to agree - so this "
                "has not been told apart from total-float criticality on real data.",
            )
        )
    return found


def _has_own_week(record) -> bool:
    """Whether the calendar states any working day of its own.

    Read off the raw `clndr_data` rather than the built calendar, because the
    built one has already inherited - by then the question cannot be asked.
    """
    return "(s|" in (record.clndr_data or "")


def _shape(programme, activities) -> list[Limitation]:
    found = []
    # Several calendars is no longer worth saying. A programme with three of
    # them, sixty-six relationships crossing between them and lag taken on the
    # predecessor's calendar reproduces P6 exactly on every early date, late
    # date, total float and free float - so the warning that used to go here
    # would now be telling the reader something untrue, in the one part of
    # this tool whose whole job is being honest about what it cannot do.
    #
    # What a calendar built on another one does is still unproven: the engine
    # resolves `base_clndr_id` by recursion, and no programme measured against
    # P6 has contained one.
    used = {a.clndr_id or programme.project.clndr_id for a in activities}
    # Only a calendar that actually *leans* on its parent. A project calendar
    # in P6 normally carries a full copy of the week and the holidays it was
    # made from, and 3,500 activities on fifteen such calendars reproduce P6
    # exactly - so naming those would be the stale caveat of decision 71 all
    # over again. What has never been measured is a calendar with no week of
    # its own, which is the one case where the inheritance code decides the
    # answer.
    derived = sorted(
        c.clndr_id
        for c in programme.calendars.values()
        if c.clndr_id in used and c.base_clndr_id and not _has_own_week(c)
    )
    if derived:
        found.append(
            Limitation(
                "derived_calendars",
                UNVERIFIED,
                f"{_plural(len(derived), 'calendar is', 'calendars are')} built on "
                "another calendar rather than standing alone. Inheriting a parent's "
                "working time is implemented but has never been checked against P6, "
                "and a calendar is where float and the critical path get subtle.",
                len(derived),
            )
        )
    # An as-late-as-possible activity is pushed forward until a successor
    # would have to move. One with no successor has nothing to push against,
    # so it goes to its late dates - which is what P6's wording implies and
    # what nothing has measured, since all 363 of the only sample had one.
    has_successor = {r.pred_task_id for r in programme.relationships}
    open_alap = _count(
        activities,
        lambda a: "CS_ALAP" in (a.cstr_type or "", a.cstr_type2 or "")
        and a.task_id not in has_successor,
    )
    if open_alap:
        found.append(
            Limitation(
                "alap_without_successors",
                UNVERIFIED,
                f"{_plural(open_alap, 'as-late-as-possible activity has', 'as-late-as-possible activities have')} "
                "no successor, so there is nothing to schedule them as late as. They "
                "are put on their late dates; the programme this rule was read off had "
                "no such activity.",
                open_alap,
            )
        )
    external = sum(1 for r in programme.relationships if r.is_external)
    if external:
        found.append(
            Limitation(
                "external_links",
                UNSUPPORTED,
                f"{_plural(external, 'relationship comes', 'relationships come')} from another "
                "project, and this schedules them from that project's activities as "
                "this file stores them. P6 used the other project's dates as they "
                "stood when it was last scheduled, which the export does not record, "
                "so the activities below such a link can differ from P6's by weeks.",
                external,
            )
        )
    if programme.project.must_finish_by:
        found.append(
            Limitation(
                "must_finish_by",
                UNVERIFIED,
                "This programme has a must-finish-by date, which drives the backward "
                "pass and can produce negative float. Unit-tested, but the fixture "
                "has none.",
            )
        )
    return found
