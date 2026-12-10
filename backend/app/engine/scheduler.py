"""The CPM pass: what P6 does when you press F9.

The rules here are the ones the fixture settled, not the ones the textbook
gives. Three in particular (decisions.md 18 and 19):

- An activity with duration starts at the beginning of a work period and
  finishes at the end of one. A finish milestone instead sits on its driver's
  instant, which is why it is the only thing that may start at a shift end.
- A completed predecessor drives from its actual finish. P6 writes the data
  date into early_end_date for completed work, so that field is not an input.
- Work that exactly fills a shift ends at the shift's end; moving on to the
  next working instant is a separate step, and conflating them puts every
  finish in the programme out by a shift.

P6's own results live on Activity.p6 and are never read here.
"""

import heapq
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from app.engine.calendars import CalendarError, WorkCalendar, build_work_calendars
from app.engine.network import CircularLogicError, Network, build_network
from app.parsing.model import Activity, Programme, Relationship

__all__ = ["ScheduledActivity", "Schedule", "schedule", "CircularLogicError"]

_START_CONSTRAINTS_EARLY = {"CS_MSOA", "CS_MSO", "CS_MANDSTART"}
_FINISH_CONSTRAINTS_EARLY = {"CS_MEOA", "CS_MEO", "CS_MANDFIN"}
_FINISH_CONSTRAINTS_LATE = {"CS_MEOB", "CS_MEO", "CS_MANDFIN"}
_HARD = {"CS_MANDSTART", "CS_MANDFIN"}

_DRIVEN_BY_FINISH = ("PR_FS", "PR_FF")
_DRIVES_START = ("PR_FS", "PR_SS")


def _is_alap(a: Activity) -> bool:
    return "CS_ALAP" in (a.cstr_type or "", a.cstr_type2 or "")


def _under(moment: datetime, ceiling: datetime | None) -> datetime:
    """`moment`, held at or below the end of the programme."""
    return moment if ceiling is None or moment <= ceiling else ceiling


#: P6 writes float to six decimal places. Decision 73 made the same move for
#: dates - land where P6 lands, rather than carrying a precision it never had.
_P6_DECIMALS = 6


def _as_p6_writes(hours: float | None) -> float | None:
    """A float figure at the precision P6 stores it in.

    543 of Programme C's activities agreed with P6 on all four dates and
    disagreed on total float, every one of them by less than a millionth of
    an hour: 776.0166666666667 against P6's 776.016667. An activity on a
    calendar whose shift runs to 16:59 produces thirds of an hour forever,
    and comparing the unrounded figure to the one in the file is comparing
    two different answers to the same question.

    This is the output, not the arithmetic. The hours that drive the
    as-late-as-possible slide and the backward pass stay at full precision,
    because an error rounded in at each step would compound down a chain -
    the same reasoning decision 73 records for dates.
    """
    return None if hours is None else round(hours, _P6_DECIMALS)


@dataclass
class ScheduledActivity:
    """What the pass computed. Deliberately shaped like P6Result for Phase 4."""

    task_id: str
    task_code: str
    early_start: datetime | None = None
    early_finish: datetime | None = None
    late_start: datetime | None = None
    late_finish: datetime | None = None
    total_float: float | None = None
    free_float: float | None = None
    is_critical: bool = False


@dataclass
class Schedule:
    activities: dict[str, ScheduledActivity] = field(default_factory=dict)
    data_date: datetime | None = None
    project_finish: datetime | None = None
    # Always computed, whatever critical_path_type says, so the two definitions
    # of critical can be compared on any programme rather than only where one
    # of them happens to be configured.
    longest_path: set[str] = field(default_factory=set)
    # The predecessors that set each activity's early dates. Empty where
    # nothing upstream did: the activity sits at the data date, or a
    # constraint holds it.
    driving: dict[str, set[str]] = field(default_factory=dict)

    def __getitem__(self, task_id: str) -> ScheduledActivity:
        return self.activities[task_id]

    def by_code(self, task_code: str) -> ScheduledActivity:
        return next(a for a in self.activities.values() if a.task_code == task_code)


def schedule(programme: Programme) -> Schedule:
    """Reschedule a programme the way F9 would."""
    return _Scheduler(programme).run()


class _Scheduler:
    def __init__(self, programme: Programme) -> None:
        self.programme = programme
        self.options = programme.schedule_options
        self.activities = programme.activities
        self.calendars = build_work_calendars(programme.calendars)
        self.network: Network = build_network(programme)
        self.data_date = programme.data_date
        self.driving: dict[str, set[str]] = {}
        self._durations: dict[str, float] = {}
        self._by_wbs: dict[str | None, list[Activity]] | None = None
        self._wbs_children: dict[str | None, list[str]] | None = None
        self.result = Schedule(data_date=self.data_date)
        for task_id, a in self.activities.items():
            self.result.activities[task_id] = ScheduledActivity(task_id, a.task_code)

    # -- calendars ---------------------------------------------------------

    def calendar(self, a: Activity) -> WorkCalendar:
        """The activity's calendar, or a clear account of why there isn't one.

        A TASK row can name a calendar the file does not contain - a partial
        export, or a CALENDAR table that was trimmed. Reaching for it by
        subscript turns that into a KeyError carrying nothing but an id, which
        reaches the user as a server fault rather than as a fact about their
        file.
        """
        clndr_id = a.clndr_id or self.programme.project.clndr_id
        calendar = self.calendars.get(clndr_id) if clndr_id else None
        if calendar is None:
            raise CalendarError(
                f"{a.task_code} uses calendar {clndr_id!r}, which is not in this "
                "file - the export is missing its CALENDAR rows"
                if clndr_id
                else f"{a.task_code} has no calendar and the project has no default"
            )
        return calendar

    def lag_calendar(self, rel: Relationship, pred: Activity, succ: Activity):
        """None means elapsed time - a 24-hour calendar has no non-working gaps."""
        mode = self.options.calendar_on_relationship_lag
        if mode == "rcal_Successor":
            return self.calendar(succ)
        if mode == "rcal_24Hour":
            return None
        if mode == "rcal_Project":
            project_calendar = self.calendars.get(self.programme.project.clndr_id or "")
            if project_calendar is None:
                raise CalendarError(
                    "lag is measured on the project calendar, and this file has no project calendar"
                )
            return project_calendar
        return self.calendar(pred)

    @staticmethod
    def _offset(cal, moment: datetime, hours: float) -> datetime:
        if not hours:
            return moment
        if cal is None:
            return moment + timedelta(hours=hours)
        return cal.add_work_hours(moment, hours)

    # -- boundary conventions ---------------------------------------------

    @staticmethod
    def _at_shift_end(cal: WorkCalendar, moment: datetime) -> bool:
        return cal.is_shift_end(moment)

    @staticmethod
    def _at_shift_start(cal: WorkCalendar, moment: datetime) -> bool:
        return cal.is_shift_start(moment)

    def _as_start(self, a: Activity, cal: WorkCalendar, moment: datetime) -> datetime:
        """Advance to where work can begin.

        A finish milestone marks work ending, so it may sit at a shift end; an
        activity that has to do work cannot, because no work remains that day.
        """
        if a.task_type == "TT_FinMile" and self._at_shift_end(cal, moment):
            return moment
        return cal.next_working_start(moment)

    def _as_finish(
        self, a: Activity, cal: WorkCalendar, moment: datetime, *, forward: bool = False
    ) -> datetime:
        """Retreat to where work can end.

        The exact mirror of _as_start, and it has to be: a successor starting
        Monday 08:00 is driven by a predecessor finishing Friday 16:00, not by
        one finishing Monday 08:00. Running a late finish through _as_start
        instead puts it a shift late, which is 207 of the 243 late finishes in
        Programme A.

        A milestone is not pulled back. The exception in _as_start was written
        for a start milestone only, which was right as far as Programme A went
        and wrong in general: a milestone has no duration, so a shift start is
        as valid a moment for it as a shift end, and there is no work left
        undone by leaving it there.

        Programme C settles it. 51 of its finish milestones are driven by an
        FF link from a milestone that P6 placed at 08:00; a zero-duration
        activity finishing when its predecessor finishes must then also be at
        08:00, and P6 puts it there. Retreating to the previous evening moved
        every one of them a shift early.

        **The widening is forward-only.** A start milestone keeps its original
        exception in both passes - Programme A has one whose late dates P6
        puts at a shift start, and dropping that rule from the backward pass
        moves it. But a *finish* milestone at a shift start is a forward-pass
        answer only: letting late dates sit there too moves Programme A off
        P6 again. The two passes genuinely differ here, so the rule says
        which one it is for rather than assuming the symmetry that holds
        everywhere else in this pair.
        """
        if a.task_type == "TT_Mile" and self._at_shift_start(cal, moment):
            return moment
        if forward and self._is_milestone(a) and self._at_shift_end(cal, moment):
            return moment
        if forward and self._at_shift_start(cal, moment):
            return moment
        if forward and not cal.is_working(moment) and not self._at_shift_end(cal, moment):
            # The retreat above is for converting a successor's start into the
            # finish that drives it - a link traversal, on a moment that is
            # working time by construction. A finish-to-finish link crossing
            # calendars hands this a moment that is not: a predecessor whose
            # day ends at 17:00 driving an activity whose day ends at 16:00.
            # Four of Programme C's do exactly that, and P6 moves every one
            # forward to the next working start rather than back to the
            # previous working finish - the same direction a date in
            # non-working time is moved everywhere else in the pass.
            return cal.next_working_start(moment)
        return cal.previous_working_finish(moment)

    @staticmethod
    def _is_milestone(a: Activity) -> bool:
        return a.task_type in ("TT_Mile", "TT_FinMile")

    # -- what a predecessor offers ----------------------------------------

    def driving_finish(self, p: Activity) -> datetime | None:
        """Completed work drives from its actual finish (decisions.md 19)."""
        if p.is_complete:
            return p.act_end_date
        return self.result.activities[p.task_id].early_finish

    def driving_start(self, p: Activity) -> datetime | None:
        if p.is_started and p.act_start_date:
            return p.act_start_date
        return self.result.activities[p.task_id].early_start

    def _applies(self, rel: Relationship, succ: Activity, pred: Activity) -> bool:
        """Progress override drops logic into work that has already started."""
        if self.options.progress_override and succ.is_started and not pred.is_complete:
            return False
        return True

    # -- passes ------------------------------------------------------------

    def run(self) -> Schedule:
        self._forward()
        self._backward()
        self._as_late_as_possible()
        self._span()
        self._float()
        self.result.driving = self.driving
        return self.result

    def _forward(self) -> None:
        for task_id in self.network.order:
            a = self.activities[task_id]
            out = self.result.activities[task_id]
            if a.is_complete:
                out.early_start, out.early_finish = a.act_start_date, a.act_end_date
                continue
            out.early_start, out.early_finish = self._forward_one(a)

        finishes = [
            s.early_finish
            for task_id, s in self.result.activities.items()
            if s.early_finish
            and not self.activities[task_id].is_complete
            and not self.network.is_spanning(task_id)
        ]
        self.result.project_finish = max(finishes) if finishes else None

    def _forward_one(self, a: Activity) -> tuple[datetime | None, datetime | None]:
        cal = self.calendar(a)
        duration = self.duration_of(a)

        start_floor = self.data_date
        finish_floor: datetime | None = None
        candidates: list[tuple[Relationship, datetime, bool]] = []

        for rel in self.network.driving_predecessors_of(a.task_id):
            pred = self.activities.get(rel.pred_task_id)
            if pred is None or not self._applies(rel, a, pred):
                continue
            anchor = (
                self.driving_finish(pred)
                if rel.pred_type in _DRIVEN_BY_FINISH
                else self.driving_start(pred)
            )
            if anchor is None:
                continue
            driven = self._offset(
                self.lag_calendar(rel, pred, a), anchor, rel.lag_hr_cnt or 0.0
            )
            drives_start = rel.pred_type in _DRIVES_START
            candidates.append((rel, driven, drives_start))
            if drives_start:
                start_floor = driven if start_floor is None else max(start_floor, driven)
            else:
                finish_floor = (
                    driven if finish_floor is None else max(finish_floor, driven)
                )

        if a.external_early_start_date:
            start_floor = (
                a.external_early_start_date
                if start_floor is None
                else max(start_floor, a.external_early_start_date)
            )

        if start_floor is None:
            return None, None

        from_logic = self._as_start(a, cal, start_floor)
        early_start = self._apply_start_constraint(a, cal, from_logic)
        held_by_constraint = early_start != from_logic
        duration = self._expected_duration(a, cal, early_start, duration)
        early_finish = cal.add_work_hours(early_start, duration)

        drove_the_finish = finish_floor is not None and finish_floor > early_finish
        if drove_the_finish:
            early_finish = self._as_finish(a, cal, finish_floor, forward=True)
            early_start = cal.add_work_hours(early_finish, -duration)

        constrained = self._apply_finish_constraint(a, cal, early_finish)
        if constrained != early_finish:
            early_finish = constrained
            early_start = cal.add_work_hours(early_finish, -duration)
            held_by_constraint = True

        # Nothing left to do is scheduled before the data date - not even by
        # a mandatory constraint. The constraint still binds the backward
        # pass, which is where it shows: as negative float.
        if self.data_date is not None:
            floor = self._as_start(a, cal, self.data_date)
            if early_start < floor:
                early_start = floor
                early_finish = cal.add_work_hours(early_start, duration)
                held_by_constraint = True

        self.driving[a.task_id] = self._drivers(
            candidates,
            start_floor,
            finish_floor,
            drove_the_finish,
            held_by_constraint,
        )
        return early_start, early_finish

    def _drivers(
        self,
        candidates: list[tuple[Relationship, datetime, bool]],
        start_floor: datetime | None,
        finish_floor: datetime | None,
        drove_the_finish: bool,
        held_by_constraint: bool,
    ) -> set[str]:
        """Which predecessors actually determined this activity's dates.

        The longest path is built from these. A predecessor drives only if its
        driven date is the one that won, so an activity sitting at the data
        date or pinned by a constraint is driven by neither logic nor anything
        upstream of it - which is exactly where a longest path should stop.
        """
        if held_by_constraint:
            return set()
        if drove_the_finish:
            return {
                rel.pred_task_id
                for rel, driven, drives_start in candidates
                if not drives_start and driven == finish_floor
            }
        if start_floor is None or (self.data_date and start_floor <= self.data_date):
            return set()
        return {
            rel.pred_task_id
            for rel, driven, drives_start in candidates
            if drives_start and driven == start_floor
        }

    def _apply_start_constraint(
        self, a: Activity, cal: WorkCalendar, early_start: datetime
    ) -> datetime:
        """The constraint's date, as a moment work can actually start.

        A start constraint whose date falls in non-working time does not hold
        the activity there - P6 moves it to the next working start on the
        activity's own calendar, the same normalisation a date arrived at
        through logic already gets a few lines above.

        Measured, on Programme B: of its twelve unfinished `CS_MSOA`
        activities, the ten constrained to working days matched P6 exactly
        while taking the date literally, and the two constrained to a bank
        holiday - Easter Monday and the Spring Bank Holiday, both non-working
        on their calendar - were a day early. Ten controls, two treatments,
        one variable.

        It hid for a long time because the finish is right either way:
        duration is counted in working time, so a start on the holiday and a
        start on the next morning produce the same finish, the same total
        float and the same critical path. Only the start date is wrong, and
        only on a constraint that happens to land on a holiday - Programme A has
        none, so 243 activities never showed it.

        **A mandatory date rolls forward too**, and that is measured rather
        than reasoned. It was left exactly where it was written on the
        argument that the constraint overriding the logic might mean
        overriding the calendar, and that nothing had seen the case.
        Programme C has one: a mandatory start written on a Friday its
        calendar does not work, which P6 puts on the Monday. Overriding the
        logic turns out not to mean overriding the working week.

        `CS_MSO` is rolled with `CS_MSOA` on the same argument - an activity
        cannot begin in non-working time - though only `CS_MSOA` and
        `CS_MANDSTART` have been observed doing it.

        The mirror case - a *finish* constraint in non-working time - is still
        unverified. Both of Programme B's landed on working instants, and
        guessing whether P6 reaches forward or back is how `_as_finish` came
        to be wrong once already.
        """
        for kind, when in ((a.cstr_type, a.cstr_date), (a.cstr_type2, a.cstr_date2)):
            if not kind or not when or kind not in _START_CONSTRAINTS_EARLY:
                continue
            when = self._as_start(a, cal, when)
            if kind in _HARD or kind == "CS_MSO" or when > early_start:
                early_start = when
        return early_start

    def _apply_finish_constraint(
        self, a: Activity, cal: WorkCalendar, early_finish: datetime
    ) -> datetime:
        """The constraint's date, as a moment work can actually end.

        The mirror of `_apply_start_constraint`, and decision 69 left it open
        on purpose: both of Programme B's finish constraints landed on
        working instants, and guessing whether P6 reaches forward or back is
        how `_as_finish` came to be wrong once already.

        Programme C answers it. Eight of its finish milestones carry a
        `CS_MEOA` written at 17:00 on a calendar whose day ends at 16:00, and
        P6 puts every one on the next working morning - forward, by fifteen
        hours over a night and sixty-three over a weekend. A constraint date
        that is already a working instant is left alone, which is what the
        two at 16:00 in decision 72 showed and what this still does.

        **Work with a duration goes the other way.** A task carrying the same
        17:00 `CS_MEOA` on the same 16:00 calendar finishes at 16:00 that day
        in P6, not the next morning (decision 93, a fourth programme). Both
        follow from one rule: P6 counts the duration back from the constraint
        date and schedules forward from there. Eight hours back from 17:00 is
        08:00, and eight forward again ends at 16:00 - the last working
        instant before the date. A milestone has no duration to count back,
        so it starts at 17:00, which is not working time, and moves to the
        next working morning.
        """
        duration = self.duration_of(a)
        for kind, when in ((a.cstr_type, a.cstr_date), (a.cstr_type2, a.cstr_date2)):
            if not kind or not when or kind not in _FINISH_CONSTRAINTS_EARLY:
                continue
            if not self._at_shift_end(cal, when) and not cal.is_working(when):
                when = (
                    cal.previous_working_finish(when)
                    if duration > 0
                    else cal.next_working_start(when)
                )
            if kind in _HARD or kind == "CS_MEO" or when > early_finish:
                early_finish = when
        return early_finish

    # -- backward pass -----------------------------------------------------

    def _project_late_finish(self) -> datetime | None:
        must_finish = self.programme.project.must_finish_by
        if must_finish and self.options.use_project_end_date_for_float:
            return must_finish
        return self.result.project_finish

    def _backward(self) -> None:
        ceiling = self._project_late_finish()
        for task_id in reversed(self.network.order):
            a = self.activities[task_id]
            out = self.result.activities[task_id]
            if a.is_complete:
                out.late_start, out.late_finish = out.early_start, out.early_finish
                continue
            out.late_start, out.late_finish = self._backward_one(a, ceiling)

    def _backward_one(self, a: Activity, ceiling):
        cal = self.calendar(a)
        duration = self.duration_of(a)

        finish_cap: datetime | None = None
        start_cap: datetime | None = None

        for rel in self.network.driving_successors_of(a.task_id):
            succ = self.activities.get(rel.task_id)
            if succ is None or succ.is_complete or not self._applies(rel, succ, a):
                continue
            s = self.result.activities[rel.task_id]
            anchor = s.late_start if rel.pred_type in _DRIVES_START else s.late_finish
            if anchor is None:
                continue
            driven = self._offset(
                self.lag_calendar(rel, a, succ), anchor, -self._late_lag(rel, succ)
            )
            if rel.pred_type in _DRIVEN_BY_FINISH:
                finish_cap = driven if finish_cap is None else min(finish_cap, driven)
            else:
                start_cap = driven if start_cap is None else min(start_cap, driven)

        # The ceiling is not only the fallback for an activity with no
        # successor. Nothing may finish later than the end of the programme,
        # and logic can ask for it to: a start-to-start successor caps the
        # start and leaves the finish to run on past the end, and a
        # finish-to-finish link with a negative lag reaches past it directly.
        # Programme C has both, and P6 clips every one.
        if finish_cap is None and start_cap is None:
            finish_cap = ceiling
        if finish_cap is None and start_cap is not None:
            finish_cap = cal.add_work_hours(start_cap, duration)
        if finish_cap is None:
            # No successor, and no project finish to fall back on because
            # every activity that has one is spanning. Nothing can be said
            # about this activity's late dates, which is better than a crash.
            return None, None

        late_finish = self._apply_late_finish_constraint(
            a, self._as_finish(a, cal, _under(finish_cap, ceiling))
        )
        late_start = cal.add_work_hours(late_finish, -duration)

        if start_cap is not None and start_cap < late_start:
            # A successor that only holds the start back governs the start,
            # and the finish follows from it - not the other way round. The
            # cap itself still has to land where work can happen, and it is
            # the *latest* such moment at or before the cap: a start-to-
            # finish successor on a calendar whose day ends at 17:00 caps an
            # activity whose day ends at 16:00, and P6 puts its late start at
            # 16:00 that same day rather than 08:00 the next.
            #
            # Deriving the start from the finish instead reaches the right
            # finish by the wrong route and then hands back a start a shift
            # late, which is what Programme C's one start-to-finish successor
            # showed.
            if cal.is_working(start_cap) or self._at_shift_end(cal, start_cap):
                late_finish = self._as_finish(
                    a, cal, _under(cal.add_work_hours(start_cap, duration), ceiling)
                )
                late_start = cal.add_work_hours(late_finish, -duration)
            else:
                late_start = cal.previous_working_finish(start_cap)
                late_finish = _under(
                    cal.add_work_hours(late_start, duration), ceiling
                )

        return self._apply_late_start_constraint(a, cal, late_start, late_finish)

    @staticmethod
    def _late_lag(rel: Relationship, succ: Activity) -> float:
        """A lag stops holding anything back once the event it measures to has happened.

        PA-470 may start 80 hours after PA-270 starts - but it has started,
        so that condition is now historical fact, and P6 caps PA-270's late
        start at PA-470's late start with no lag subtracted.

        The lag on an FF link is not dead in the same way: PA-450 is in
        progress but has not finished, so the 40 hours between the two
        finishes still bind, and P6 does subtract them. The rule is therefore
        about which end of the successor the relationship drives, not about
        whether the successor has started - dropping the lag for every started
        successor fixes PA-270 and breaks PA-1900.

        A completed successor never reaches here; the backward pass skips it.
        """
        if rel.pred_type in _DRIVES_START and succ.is_started:
            return 0.0
        return rel.lag_hr_cnt or 0.0

    def _apply_late_finish_constraint(self, a: Activity, late_finish: datetime):
        """A mandatory *start* does not pin the finish, which is what the old
        `kind in _HARD` here said. It pinned the late finish to a start date
        and then subtracted the duration from it, putting the whole activity
        one duration early. Three of Programme C's four mandatory starts show
        it; the fourth has no duration, so the bug cancelled."""
        for kind, when in ((a.cstr_type, a.cstr_date), (a.cstr_type2, a.cstr_date2)):
            if not kind or not when:
                continue
            if kind in ("CS_MANDFIN", "CS_MEO"):
                late_finish = when
            elif kind in _FINISH_CONSTRAINTS_LATE and when < late_finish:
                late_finish = when
        return late_finish

    def _apply_late_start_constraint(
        self, a: Activity, cal: WorkCalendar, late_start: datetime, late_finish: datetime
    ) -> tuple[datetime, datetime]:
        """A constraint that fixes the start fixes it in both passes.

        `CS_MSO` and `CS_MANDSTART` say the activity starts on a date, not on
        or after it, so the backward pass has no more freedom than the forward
        one did. Measured on Programme C's one start-on and four mandatory
        starts: P6 gives every one a late start equal to its early start.

        Without this the activity carries float it does not have, and so does
        everything behind it - the start-on one alone was reporting 256 hours
        where P6 reports none, which is the difference between an activity on
        the critical path and one off it.
        """
        duration = self.duration_of(a)
        for kind, when in ((a.cstr_type, a.cstr_date), (a.cstr_type2, a.cstr_date2)):
            if not kind or when is None:
                continue
            if kind in ("CS_MSO", "CS_MANDSTART"):
                late_start = self._as_start(a, cal, when)
                late_finish = cal.add_work_hours(late_start, duration)
            elif kind == "CS_MSOB":
                # Start on or before: a ceiling on the late start, as finish on
                # or before is on the late finish. Only ever brings it in.
                cap = self._as_start(a, cal, when)
                if cap < late_start:
                    late_start = cap
                    late_finish = cal.add_work_hours(late_start, duration)
        return late_start, late_finish

    # -- how long the work takes -------------------------------------------

    def duration_of(self, a: Activity) -> float:
        """The remaining duration this pass is working to.

        Normally the field. An activity with an expected finish has had that
        field rewritten by P6 from the span its own dates produced, so the
        number in the export is an answer rather than an input - correct for
        the schedule it was exported with and stale for any other. The
        forward pass replaces it with the span from the start the logic
        actually gives, and records that here so the backward pass and the
        float measure the same activity the forward pass did.
        """
        return self._durations.get(a.task_id, a.remain_drtn_hr_cnt or 0.0)

    def _expected_duration(
        self, a: Activity, cal: WorkCalendar, early_start: datetime, duration: float
    ) -> float:
        """Work back from the expected finish to how long is left.

        This is what `sched_use_expect_end_flag` turns on: the planner states
        when the activity will finish and P6 recalculates the remaining
        duration to suit, rather than letting the duration decide the finish.

        **On an unedited programme it changes nothing, and that is the point.**
        All 74 of Programme C's expected finishes already carry a
        `remain_drtn_hr_cnt` equal to the working hours between the dates P6
        published, so reading the field reproduces P6 exactly - which is how
        this could sit declared unsupported while being right on every one of
        them. It stops being right the moment anything moves the start, which
        in a what-if tool is the only situation that matters: P6 would hold
        the finish and shorten the work, and reading the stale field holds the
        work and moves the finish.

        A start that has already passed the expected finish leaves nothing to
        do. P6 writes a remaining duration of zero and puts the finish on the
        start, which is exactly what two of the 74 show.
        """
        if not self.options.use_expect_end or a.expect_end_date is None:
            return duration
        expected = self._as_finish(a, cal, a.expect_end_date)
        derived = max(0.0, cal.work_hours_between(early_start, expected))
        self._durations[a.task_id] = derived
        return derived

    # -- spanning activities ----------------------------------------------

    def _span(self) -> None:
        """Fill in the activities whose dates are read off their neighbours.

        A level-of-effort activity and a WBS summary activity have no duration
        of their own in the sense the forward pass means: the number in
        `remain_drtn_hr_cnt` is what P6 wrote back after measuring the span,
        not an input that produced it. Scheduling them as ordinary tasks is
        what the limitations panel used to declare unsupported, and it was
        wrong in both directions at once - their own dates were arbitrary, and
        because they then drove their successors the error leaked into real
        work.

        Runs after both passes, because a spanning activity's finish is read
        off activities that come *after* it in the order. That is also why it
        cannot be folded into the forward sweep: the sweep's whole invariant
        is that nothing looks forward.
        """
        loe = [
            task_id
            for task_id in self.network.order
            if self.activities[task_id].task_type == "TT_LOE"
        ]
        # Topological order for the starts, which read backwards, and the
        # reverse for the finishes, which read forwards. A chain of level-of-
        # effort activities then resolves in one sweep each way rather than
        # depending on dictionary order.
        for task_id in loe:
            self._span_start(self.activities[task_id])
        for task_id in reversed(loe):
            self._span_finish(self.activities[task_id])
        for task_id in loe:
            self._clamp_span(self.result.activities[task_id])

        for a in self.activities.values():
            if a.task_type == "TT_WBS":
                self._span_wbs(a)

    def _span_start(self, a: Activity) -> None:
        """The earliest point any predecessor allows.

        The *earliest*, not the latest, and this is the one place in the pass
        where that is so. An ordinary activity waits for all of its
        predecessors, so the binding one is the last. A level of effort is not
        waiting for anything - it measures a period of attention, and the
        period opens as soon as the first thing it attends to can begin.
        Programme C settles it: one of its twelve has two finish-to-start
        predecessors fourteen months apart, and P6 starts it with the earlier.
        """
        cal = self.calendar(a)
        out = self.result.activities[a.task_id]
        early: datetime | None = None
        late: datetime | None = None
        for rel in self.network.predecessors_of(a.task_id):
            pred = self.activities.get(rel.pred_task_id)
            if pred is None:
                continue
            p = self.result.activities[pred.task_id]
            by_finish = rel.pred_type in _DRIVEN_BY_FINISH
            lag_cal = self.lag_calendar(rel, pred, a)
            lag = rel.lag_hr_cnt or 0.0
            anchor = self.driving_finish(pred) if by_finish else self.driving_start(pred)
            if anchor is not None:
                moment = cal.next_working_start(self._offset(lag_cal, anchor, lag))
                early = moment if early is None else min(early, moment)
            anchor = p.late_finish if by_finish else p.late_start
            if anchor is not None:
                moment = cal.next_working_start(self._offset(lag_cal, anchor, lag))
                late = moment if late is None else min(late, moment)
        # An actual start is a fact, not a span. Nothing measured says what P6
        # does with a level of effort that has begun - all twelve in Programme
        # C are unstarted - so the one thing certain not to be wrong is to
        # leave the recorded date alone. The limitations panel says as much.
        if early is not None and not a.is_started:
            out.early_start = early
        if late is not None:
            out.late_start = late

    def _span_finish(self, a: Activity) -> None:
        """The latest point any successor needs it to run to.

        The mirror of _span_start: the period closes when the last thing it
        attends to is done with it. A successor's start is normalised back to
        the previous working finish, the same step that stops an ordinary
        finish-to-start pair being read as finishing on the morning its
        successor begins.
        """
        cal = self.calendar(a)
        out = self.result.activities[a.task_id]
        early: datetime | None = None
        late: datetime | None = None
        for rel in self.network.successors_of(a.task_id):
            succ = self.activities.get(rel.task_id)
            if succ is None:
                continue
            s = self.result.activities[succ.task_id]
            by_start = rel.pred_type in _DRIVES_START
            lag_cal = self.lag_calendar(rel, a, succ)
            lag = -(rel.lag_hr_cnt or 0.0)
            anchor = s.early_start if by_start else s.early_finish
            if anchor is not None:
                moment = cal.previous_working_finish(self._offset(lag_cal, anchor, lag))
                early = moment if early is None else max(early, moment)
            anchor = s.late_start if by_start else s.late_finish
            if anchor is not None:
                moment = cal.previous_working_finish(self._offset(lag_cal, anchor, lag))
                late = moment if late is None else max(late, moment)
        # A predecessor can close the period too: finish-to-finish from the
        # work it tracks, where P6 hangs a level of effort's finish on its
        # predecessors rather than on a successor. Its late finish then runs
        # to the latest of theirs, not to the end of the programme as an open
        # end's would (decision 93: four with no successors, all four exact).
        for rel in self.network.predecessors_of(a.task_id):
            if rel.pred_type not in ("PR_FF", "PR_SF"):
                continue
            pred = self.activities.get(rel.pred_task_id)
            if pred is None:
                continue
            p = self.result.activities[pred.task_id]
            anchor = p.late_finish if rel.pred_type == "PR_FF" else p.late_start
            if anchor is not None:
                lag_cal = self.lag_calendar(rel, pred, a)
                moment = cal.previous_working_finish(
                    self._offset(lag_cal, anchor, rel.lag_hr_cnt or 0.0)
                )
                late = moment if late is None else max(late, moment)
        if early is not None and not a.is_complete:
            out.early_finish = early
        if late is not None:
            out.late_finish = late

    @staticmethod
    def _clamp_span(out: ScheduledActivity) -> None:
        """A span cannot close before it opens.

        It can try to: the start comes from the predecessors and the finish
        from the successors, and nothing makes those two agree. Ten of
        Programme C's twelve level-of-effort activities have a predecessor
        whose late start is years beyond their own late finish, and P6 reports
        the late start and the late finish as the same instant in every one.
        """
        if out.early_start and out.early_finish and out.early_start > out.early_finish:
            out.early_start = out.early_finish
        if out.late_start and out.late_finish and out.late_start > out.late_finish:
            out.late_start = out.late_finish

    def _span_wbs(self, a: Activity) -> None:
        """A WBS summary spans the work beneath it, not its own logic.

        Its relationships are not read at all. Programme C has one with a
        finish-to-start predecessor that P6 simply ignores: the summary starts
        where the earliest activity in its branch starts, months before that
        predecessor finishes.

        The branch, not the node. Five of the six sit on a node that holds
        activities directly; the sixth sits on a parent whose own node is
        empty, so reading only the node would leave it with no dates at all.
        """
        members = [
            m
            for wbs_id in self._wbs_branch(a.wbs_id)
            for m in self._activities_by_wbs().get(wbs_id, ())
            if m.task_type != "TT_WBS"
        ]
        if not members:
            return
        out = self.result.activities[a.task_id]
        for name, pick in (
            ("early_start", min),
            ("early_finish", max),
            ("late_start", min),
            ("late_finish", max),
        ):
            seen = [
                value
                for value in (
                    getattr(self.result.activities[m.task_id], name) for m in members
                )
                if value is not None
            ]
            if seen:
                setattr(out, name, pick(seen))

    def _activities_by_wbs(self) -> dict[str | None, list[Activity]]:
        if self._by_wbs is None:
            grouped: dict[str | None, list[Activity]] = {}
            for a in self.activities.values():
                grouped.setdefault(a.wbs_id, []).append(a)
            self._by_wbs = grouped
        return self._by_wbs

    def _wbs_branch(self, wbs_id: str | None) -> list[str]:
        """A WBS node and every node beneath it."""
        if wbs_id is None:
            return []
        if self._wbs_children is None:
            children: dict[str | None, list[str]] = {}
            for node in self.programme.wbs.values():
                children.setdefault(node.parent_wbs_id, []).append(node.wbs_id)
            self._wbs_children = children
        branch = [wbs_id]
        stack = [wbs_id]
        while stack:
            for child in self._wbs_children.get(stack.pop(), ()):
                branch.append(child)
                stack.append(child)
        return branch

    def _successors_for_float(self, a: Activity) -> tuple[Relationship, ...]:
        """A spanning successor cannot take an activity's free float away.

        It is not waiting for the activity, so there is nothing to be early
        for. A level of effort reads its own free float off its successors in
        the ordinary way, which is why this is not simply the driving list.
        """
        if self.network.is_spanning(a.task_id):
            return self.network.successors_of(a.task_id)
        return self.network.driving_successors_of(a.task_id)

    # -- as late as possible ----------------------------------------------

    def _as_late_as_possible(self) -> None:
        """Slide the ALAP activities forward until their free float is gone.

        P6's wording is "as late as possible without delaying successor
        activities", and Programme C says exactly what that means: every one
        of its 363 as-late-as-possible activities carries a free float of
        zero. The activity is pushed forward by its own free float - the gap
        before the earliest successor would have to move - and not an hour
        further.

        That is a forward answer that depends on the successors' forward
        dates, so it cannot be computed during the sweep that produces them;
        it runs afterwards, like the spanning pass and for the same reason.

        In reverse topological order, because an ALAP activity whose successor
        is also ALAP gains room when that successor moves. Taking the
        successors first means each one is pushed against neighbours that
        have already finished moving.
        """
        moved = False
        for task_id in reversed(self.network.order):
            a = self.activities[task_id]
            if not _is_alap(a) or a.is_started:
                continue
            moved |= self._slide_late(a)
        if moved:
            # Pushing an activity into the gap in front of it makes it a
            # driver of whatever was holding that gap open, and the longest
            # path is built from the driving sets the forward sweep recorded.
            # The dates do not change - the slide consumed free float and
            # nothing else - but who drives whom does.
            self._refresh_drivers()

    def _slide_late(self, a: Activity) -> bool:
        cal = self.calendar(a)
        out = self.result.activities[a.task_id]
        if out.early_start is None or out.early_finish is None:
            return False

        slack = self._successor_slack(a, cal, out)
        if slack is None:
            # Nothing downstream at all. As late as possible then means the
            # late dates, which is where the backward pass already put the
            # ceiling. Programme C has no such activity - all 363 have a
            # successor - so this is reasoning, not measurement, and the
            # limitations check says so.
            if out.late_start is None or out.late_finish is None:
                return False
            if (out.early_start, out.early_finish) == (out.late_start, out.late_finish):
                return False
            out.early_start, out.early_finish = out.late_start, out.late_finish
            return True

        if slack <= 0:
            return False

        # The start is normalised the way any start is, which matters: adding
        # the float to a start lands on the *end* of the last period it fills,
        # and an activity that begins at 17:00 begins the next morning.
        start = self._as_start(a, cal, cal.add_work_hours(out.early_start, slack))
        finish = cal.add_work_hours(start, self.duration_of(a))
        if start == out.early_start and finish == out.early_finish:
            return False
        out.early_start, out.early_finish = start, finish
        return True

    def _refresh_drivers(self) -> None:
        """Rebuild the driving sets against the dates as they now stand.

        Re-runs the forward step for everything the slide did not touch, in
        the order the sweep used, and keeps only what it records in
        `self.driving`. The dates it recomputes are the same ones already
        there - a slide consumes free float, so by construction no successor
        moves - and discarding them rather than writing them back keeps that a
        property of this method instead of a thing to prove twice.
        """
        for task_id in self.network.order:
            a = self.activities[task_id]
            if a.is_complete or _is_alap(a) or self.network.is_spanning(task_id):
                continue
            self._forward_one(a)

    # -- float -------------------------------------------------------------

    def _longest_path(self) -> set[str]:
        """Walk back from the project finish through driving relationships.

        This is a different question from "has no float". The two agree on a
        programme with one calendar, but total float is measured on each
        activity's own calendar, so with several in play two activities with
        identical real slack can carry different float figures - and the set of
        activities at or below the threshold stops being the chain that
        actually determines the end date.
        """
        finish = self.result.project_finish
        if finish is None:
            return set()

        frontier = [
            task_id
            for task_id, out in self.result.activities.items()
            if out.early_finish == finish
            and not self.activities[task_id].is_complete
            and not self.network.is_spanning(task_id)
        ]
        on_path: set[str] = set(frontier)
        while frontier:
            task_id = frontier.pop()
            for pred_id in self.driving.get(task_id, ()):  # noqa: B007
                if pred_id not in on_path and not self.activities[pred_id].is_complete:
                    on_path.add(pred_id)
                    frontier.append(pred_id)
        return on_path

    def _float(self) -> None:
        threshold = self.programme.project.critical_drtn_hr_cnt or 0.0
        by_longest_path = (
            self.programme.project.critical_path_type == "CT_LongestPath"
        )
        self.result.longest_path = self._longest_path()

        for task_id, a in self.activities.items():
            out = self.result.activities[task_id]
            if a.is_complete or not out.early_finish or not out.late_finish:
                continue
            cal = self.calendar(a)
            if self.options.float_type == "FT_SF":
                out.total_float = _as_p6_writes(
                    cal.work_hours_between(out.early_start, out.late_start)
                )
            else:
                out.total_float = _as_p6_writes(
                    cal.work_hours_between(out.early_finish, out.late_finish)
                )
            out.free_float = _as_p6_writes(self._free_float(a, cal, out))
            out.is_critical = (
                task_id in self.result.longest_path
                if by_longest_path
                else out.total_float <= threshold
            )

    def _successor_slack(
        self, a: Activity, cal: WorkCalendar, out: ScheduledActivity
    ) -> float | None:
        """How far this activity could slip before a successor had to move.

        None means nothing downstream is waiting, which is a different answer
        from zero and is why this is not folded into _free_float: free float
        reads it as "measure to the end of the programme instead", and the
        as-late-as-possible pass reads it as "there is no successor holding
        this back, so put it on its late dates".
        """
        slack: float | None = None
        for rel in self._successors_for_float(a):
            succ = self.activities.get(rel.task_id)
            if succ is None or succ.is_complete:
                continue
            s = self.result.activities[rel.task_id]
            anchor = s.early_start if rel.pred_type in _DRIVES_START else s.early_finish
            mine = (
                out.early_finish
                if rel.pred_type in _DRIVEN_BY_FINISH
                else out.early_start
            )
            if anchor is None or mine is None:
                continue
            gap = cal.work_hours_between(
                self._offset(
                    self.lag_calendar(rel, a, succ), mine, rel.lag_hr_cnt or 0.0
                ),
                anchor,
            )
            slack = gap if slack is None else min(slack, gap)
        return slack

    def _free_float(self, a: Activity, cal: WorkCalendar, out: ScheduledActivity):
        """Slack before the earliest successor's early start would move."""
        slack = self._successor_slack(a, cal, out)
        if slack is not None:
            return max(0.0, slack)
        # A level of effort with nothing after it has none: it measures a
        # period, it does not hold anything up, and P6 reports 0 for every one
        # of the four in decision 93 - not the run to the project finish that
        # an ordinary open end gets.
        if a.task_type == "TT_LOE":
            return 0.0
        # Nothing downstream to be early for, so the slack runs to the end of
        # the programme. Returning total float instead looks equivalent and is
        # not: an open end held by a finish constraint has no total float at
        # all, and P6 still reports every working hour between it and the
        # project finish.
        #
        # Measured on Programme B's two open ends, exactly: its Project
        # Finish Milestone sits on the project finish and P6 gives it 0, and
        # its Contract Finish Milestone lands five years earlier and P6 gives
        # it 9,872 hours - which is what that calendar counts between the two.
        if out.early_finish is None or self.result.project_finish is None:
            return out.total_float
        return max(
            0.0, cal.work_hours_between(out.early_finish, self.result.project_finish)
        )


class ForwardTrial:
    """Change one activity and find where one target lands - quickly.

    Critical force reschedules the whole programme once per activity tested,
    and almost all of that work is wasted: it only reads the target's early
    finish and who drives it. Both come out of the forward pass alone, and
    the forward pass can only move what is downstream of the change. So this
    reruns the forward step for exactly the activities that are downstream
    of the changed one *and* upstream of the target, in the order the full
    sweep uses, and takes every other date from the schedule already run.

    The answer is the one a full reschedule gives, not an approximation of
    it, and the tests hold it to that on random networks. It rests on two
    facts about the pass:

    - An activity's early dates depend only on its own fields and its
      predecessors' early dates. Nothing upstream of the change, and nothing
      off to the side of it, can move.
    - The backward pass, float and the spanning pass feed nothing back into
      early dates. The one thing that does is the as-late-as-possible slide,
      which runs after the backward pass - so where an unstarted ALAP activity
      sits upstream of the target, `exact` is False and the caller must
      reschedule in full.
    """

    def __init__(self, programme: Programme, baseline: Schedule, target_id: str) -> None:
        s = _Scheduler(programme)
        # A copy, so swapping the changed activity in never touches the
        # programme the caller holds.
        s.activities = dict(programme.activities)
        for task_id, out in baseline.activities.items():
            mine = s.result.activities.get(task_id)
            if mine is not None:
                mine.early_start, mine.early_finish = out.early_start, out.early_finish
        s.driving = {task_id: set(d) for task_id, d in baseline.driving.items()}
        self._s = s
        self.target_id = target_id

        # Everything the target's dates can depend on.
        upstream = {target_id}
        stack = [target_id]
        while stack:
            for rel in s.network.driving_predecessors_of(stack.pop()):
                if rel.pred_task_id not in upstream:
                    upstream.add(rel.pred_task_id)
                    stack.append(rel.pred_task_id)
        self._upstream = upstream
        self._position = {t: i for i, t in enumerate(s.network.order)}
        self.exact = not any(
            _is_alap(s.activities[t]) and not s.activities[t].is_started
            for t in upstream
            if t in s.activities
        )

    def run(self, changed: Activity) -> tuple[datetime | None, dict[str, set[str]]]:
        """The target's early finish with `changed` in place, and the driving
        sets of the target and of the changed activity.

        Only what actually moves is stepped again. An activity whose
        predecessors all kept their dates gets exactly the answer it had -
        dates and drivers both - so the walk goes on only from what moved, in
        the full sweep's order, and stops wherever float soaks the change up.
        """
        s = self._s
        saved: dict[str, tuple] = {}
        original = s.activities[changed.task_id]
        s.activities[changed.task_id] = changed
        # Expected-finish durations are recorded by the step that derives
        # them, and anything stepped again must derive its own afresh.
        s._durations = {}
        queue = (
            [(self._position[changed.task_id], changed.task_id)]
            if changed.task_id in self._upstream
            else []
        )
        queued = {changed.task_id}
        try:
            while queue:
                _, task_id = heapq.heappop(queue)
                a = s.activities[task_id]
                if a.is_complete:
                    continue
                out = s.result.activities[task_id]
                before = (out.early_start, out.early_finish)
                saved[task_id] = (*before, s.driving.get(task_id))
                s.driving.pop(task_id, None)
                out.early_start, out.early_finish = s._forward_one(a)
                if task_id != changed.task_id and (out.early_start, out.early_finish) == before:
                    continue
                for rel in s.network.successors_of(task_id):
                    succ = rel.task_id
                    if succ in self._upstream and succ not in queued:
                        queued.add(succ)
                        heapq.heappush(queue, (self._position[succ], succ))
            return s.result.activities[self.target_id].early_finish, {
                t: set(s.driving.get(t, ())) for t in (self.target_id, changed.task_id)
            }
        finally:
            s.activities[changed.task_id] = original
            for task_id, (start, finish, driving) in saved.items():
                out = s.result.activities[task_id]
                out.early_start, out.early_finish = start, finish
                if driving is None:
                    s.driving.pop(task_id, None)
                else:
                    s.driving[task_id] = driving
