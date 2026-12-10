"""Calendar engine: work weeks, exceptions, and work-hour arithmetic.

Everything the scheduler does to a date goes through here. If this is an hour
out, every date downstream is an hour out, so it is built and tested on its own
before the CPM pass exists (development-phases.md, Phase 2).

The boundary convention is the subtle part, and it is what makes P6's dates
reproducible:

- Adding 8 hours to Monday 08:00 on a 08:00-16:00 calendar gives Monday 16:00,
  not Tuesday 08:00. Work that fills a shift exactly ends at the shift's end.
- The next activity's start is a separate question, answered by
  next_working_start(), which turns Monday 16:00 into Tuesday 08:00.

Keeping those two apart is what lets a finish milestone sit at 16:00 while its
successor starts at 08:00 the next working day - the off-by-a-shift error that
docs/p6-scheduling.md warns about.
"""

from bisect import bisect_left, bisect_right
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from functools import cached_property

from ..parsing.model import Calendar as CalendarRecord
from .clndr_data import Node, parse_clndr_data
# P6 numbers days of the week 1-7 starting at Sunday; Python's weekday() starts
# at Monday. 2 (Monday) -> 0, 1 (Sunday) -> 6.
_P6_DAY_TO_PYTHON_WEEKDAY = {1: 6, 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5}

# Exception dates are Excel serial numbers. Excel's day 1 is 1900-01-01 and it
# believes 1900 was a leap year, which puts its epoch at 1899-12-30.
_EXCEL_EPOCH = date(1899, 12, 30)

# A calendar with no working time at all would otherwise loop forever. Twenty
# years of lookahead is far past any real programme's horizon.
_MAX_DAYS_SCANNED = 365 * 20


def _to_minute(moment: datetime) -> datetime:
    """The nearest whole minute.

    P6 stores every date to the minute and holds durations to six decimal
    places, so a 159.983333-hour activity is 159 hours, 59 minutes - give or
    take the last bit of a float. Adding that as a timedelta lands a fraction
    of a second off the minute P6 wrote, and the dates then differ from P6 by
    an amount no planner could see and every comparison can.

    Rounding here rather than at the end of the pass keeps the error from
    compounding: each date is a whole minute before it becomes the input to
    the next one.
    """
    if moment.second or moment.microsecond:
        moment = moment.replace(second=0, microsecond=0) + timedelta(
            minutes=round((moment.second * 1_000_000 + moment.microsecond) / 60_000_000)
        )
    return moment


class CalendarError(ValueError):
    """A calendar cannot answer the question asked of it."""


@dataclass(frozen=True, order=True)
class Shift:
    """One continuous working period within a day."""

    start: time
    finish: time

    @property
    def ends_at_midnight(self) -> bool:
        """P6 writes a shift that runs to the end of the day as f|00:00."""
        return self.finish == time.min

    def bounds(self, day: date) -> tuple[datetime, datetime]:
        """The shift as two instants on `day`; a midnight finish is the next day."""
        start = datetime.combine(day, self.start)
        if self.ends_at_midnight:
            return start, datetime.combine(day + timedelta(days=1), time.min)
        return start, datetime.combine(day, self.finish)

    @property
    def hours(self) -> float:
        start, finish = self.bounds(date(2000, 1, 1))
        return (finish - start).total_seconds() / 3600


@dataclass(frozen=True)
class WorkCalendar:
    """A P6 calendar, resolved and ready to do arithmetic with.

    weekday_shifts is keyed by Python weekday (Monday 0). exceptions is keyed by
    date; an empty tuple means the day is non-working, a non-empty one replaces
    that weekday's shifts entirely.
    """

    clndr_id: str
    clndr_name: str
    weekday_shifts: dict[int, tuple[Shift, ...]]
    exceptions: dict[date, tuple[Shift, ...]]
    day_hr_cnt: float = 8.0
    week_hr_cnt: float = 40.0
    month_hr_cnt: float = 172.0
    year_hr_cnt: float = 2000.0

    # -- the work week ----------------------------------------------------

    def shifts_on(self, day: date) -> tuple[Shift, ...]:
        """The working periods on a given date, exceptions taking precedence."""
        if day in self.exceptions:
            return self.exceptions[day]
        return self.weekday_shifts.get(day.weekday(), ())

    def is_working_day(self, day: date) -> bool:
        return bool(self.shifts_on(day))

    def is_working(self, moment: datetime) -> bool:
        """True when the instant falls inside a shift.

        A shift's finish is not itself working time: 16:00 is the boundary, and
        no work happens in the instant that starts there.
        """
        day = moment.date()
        for shift in self.shifts_on(day):
            start, finish = shift.bounds(day)
            if start <= moment < finish:
                return True
        return False

    def is_shift_end(self, moment: datetime) -> bool:
        """A shift ending at midnight finishes on the next date, so check the day before too."""
        day = moment.date()
        for d in (day, day - timedelta(days=1)):
            if any(shift.bounds(d)[1] == moment for shift in self.shifts_on(d)):
                return True
        return False

    def is_shift_start(self, moment: datetime) -> bool:
        day = moment.date()
        return any(shift.bounds(day)[0] == moment for shift in self.shifts_on(day))

    @property
    def hours_per_week(self) -> float:
        return sum(
            shift.hours for shifts in self.weekday_shifts.values() for shift in shifts
        )

    # -- moving to a working instant --------------------------------------

    def next_working_start(self, moment: datetime) -> datetime:
        """The first working instant at or after `moment`.

        Inside a shift this returns `moment` itself. At a shift's finish, or in
        any non-working time, it returns the start of the next shift - so
        Monday 16:00 becomes Tuesday 08:00.
        """
        day = moment.date()
        for _ in range(_MAX_DAYS_SCANNED):
            for shift in self.shifts_on(day):
                shift_start, shift_finish = shift.bounds(day)
                if moment < shift_start:
                    return shift_start
                if shift_start <= moment < shift_finish:
                    return moment
            day += timedelta(days=1)
            moment = datetime.combine(day, time.min)
        raise CalendarError(
            f"calendar {self.clndr_name!r} has no working time within "
            f"{_MAX_DAYS_SCANNED} days of {moment:%Y-%m-%d}"
        )

    def previous_working_finish(self, moment: datetime) -> datetime:
        """The last working instant at or before `moment`.

        The mirror of next_working_start: inside a shift this returns `moment`,
        and at a shift's start or in non-working time it returns the finish of
        the previous shift. Tuesday 08:00 becomes Monday 16:00.
        """
        day = moment.date()
        for _ in range(_MAX_DAYS_SCANNED):
            for shift in sorted(self.shifts_on(day), reverse=True):
                shift_start, shift_finish = shift.bounds(day)
                if moment > shift_finish:
                    return shift_finish
                if shift_start < moment <= shift_finish:
                    return moment
            day -= timedelta(days=1)
        raise CalendarError(
            f"calendar {self.clndr_name!r} has no working time within "
            f"{_MAX_DAYS_SCANNED} days before {moment:%Y-%m-%d}"
        )

    # -- arithmetic -------------------------------------------------------

    def add_work_hours(self, moment: datetime, hours: float) -> datetime:
        """Move `hours` of working time from `moment`. Negative moves backwards.

        Zero hours returns `moment` untouched, without normalising it onto a
        shift: a milestone sits where the logic put it, and normalising here
        would hide a caller that placed it in non-working time.
        """
        if hours == 0:
            return moment
        if hours < 0:
            return self._subtract(moment, -hours)
        return self._add(moment, hours)

    def _add(self, moment: datetime, hours: float) -> datetime:
        # The span is held to the minute for the same reason the landing
        # moment is: P6 writes a duration to six decimal places, and
        # 80.016667 hours is eighty hours and one minute plus a millisecond
        # that does not exist. Left in, that millisecond is still owing when
        # the last shift ends, so the activity rolls into the next morning
        # and finishes a shift late. Two of Programme C's do exactly that.
        remaining = timedelta(minutes=round(hours * 60))
        position = self.next_working_start(moment)
        day = position.date()

        for _ in range(_MAX_DAYS_SCANNED):
            for shift in self.shifts_on(day):
                shift_start, shift_finish = shift.bounds(day)
                if position > shift_start:
                    if position >= shift_finish:
                        continue
                    available = shift_finish - position
                else:
                    position = shift_start
                    available = shift_finish - shift_start

                if remaining <= available:
                    # Landing exactly on the shift's finish stays there rather
                    # than rolling into the next shift.
                    return min(_to_minute(position + remaining), shift_finish)
                remaining -= available
                position = shift_finish

            day += timedelta(days=1)
            position = datetime.combine(day, time.min)
        raise CalendarError(
            f"calendar {self.clndr_name!r} ran out of working time adding {hours}h"
        )

    def _subtract(self, moment: datetime, hours: float) -> datetime:
        # The mirror of the rounding in `_add`, and for the same reason.
        remaining = timedelta(minutes=round(hours * 60))
        position = self.previous_working_finish(moment)
        day = position.date()

        for _ in range(_MAX_DAYS_SCANNED):
            for shift in sorted(self.shifts_on(day), reverse=True):
                shift_start, shift_finish = shift.bounds(day)
                if position < shift_finish:
                    if position <= shift_start:
                        continue
                    available = position - shift_start
                else:
                    position = shift_finish
                    available = shift_finish - shift_start

                if remaining <= available:
                    return max(_to_minute(position - remaining), shift_start)
                remaining -= available
                position = shift_start

            position = datetime.combine(day, time.min)
            day -= timedelta(days=1)
        raise CalendarError(
            f"calendar {self.clndr_name!r} ran out of working time subtracting {hours}h"
        )

    # -- the pieces work_hours_between count with --------------------------------------
    #
    # Derived from the work week and exceptions, neither of which changes
    # once the calendar is built, so each is computed on first use and kept.
    # cached_property writes straight into the instance dicitionary, which a
    # frozen dataclass still allows.

    @cached_property
    def _hours_by_weekday(self) -> tuple[float, ...]:
        """Working hours on an ordinary Monday, Tuesday, ... Sunday."""
        return tuple(
            sum(shift.hours for shift in self.weekday_shifts.get(weekday, ()))
            for weekday in range(7)
        )

    @cached_property
    def _week_hours(self) -> float:
        """Working hours in any seven consecutive ordinary days."""
        return sum(self._hours_by_weekday)

    @cached_property
    def _exception_days(self) -> tuple[date, ...]:
        """Every exception date, sorted, so a range can be found by bisection"""
        return tuple(sorted(self.exceptions))

    @cached_property
    def _exception_deltas(self) -> tuple[float, ...]:
        """What each exception adds to, or takes off, its ordinary weekday.
        
        Held as a difference rather than a total so a span can be counted from
        the work week alone and then corrected only on the few days that
        differ. A holiday is a negative delta, a worked Saturday a positive one.
        """
        by_weekday = self._hours_by_weekday
        return tuple(
            sum(shift.hours for shift in self.exceptions[day])
            - by_weekday[day.weekday()]
            for day in self._exception_days
        )

    def _hours_within(
            self, day: date, start: datetime, finish: datetime
    ) -> timedelta:
        """How much of one day's working time falls inside [start, finish]."""
        total = timedelta()
        for shift in self.shifts_on(day):
            shift_start, shift_finish = shift.bounds(day)
            overlap_start = max(shift_start, start)
            overlap_finish = min(shift_finish, finish)
            if overlap_finish > overlap_start:
                total += overlap_finish - overlap_start
        return total

    def _whole_days(self, first: date, last: date) -> float:
        """Working hours on every day in [first, last], without walking them.
        
        Whole weeks are counted by multiplication - any seven consecutive days
        hold one of each weekday - and only the odd days left over are added
        up. Exceptions are sparse, so rather than asking every date whether it
        has once, the range of exception dates is found by bisection and those
        few are corrected.
        """
        if last < first:
            return 0.0
        days = (last - first).days + 1
        weeks, odd_days = divmod(days, 7)
        by_weekday = self._hours_by_weekday
        total = weeks * self._week_hours
        weekday = first.weekday()
        for _ in range(odd_days):
            total += by_weekday[weekday]
            weekday = (weekday + 1) % 7

        exception_days = self._exception_days
        deltas = self._exception_deltas
        for i in range(
            bisect_left(exception_days, first), bisect_right(exception_days, last)
        ):
            total += deltas[i]
        return total

    def work_hours_between(self, start: datetime, finish: datetime) -> float:
        """Working hours in [start, finish]. Negative when finish preceds start.
        
        Counted in three pieces - the part of the first day inside the span,
        every whole day between, and the part of the last day inside it - 
        rather than by walking the span a day at a time.
        
        Walking it is what this used to do, and it is what made a reschedule
        quadratic: total float calls this once per activity and the span it
        counts *is* the float, so a longer programme means more calls and
        a longer walk inside each one. Twelve thousand activities over a
        five-year critical path spent fifty seconds here, forty-one million
        days of it.
        """
        if finish == start:
            return 0.0
        if finish < start:
            return -self.work_hours_between(finish, start)

        first, last = start.date(), finish.date()
        if first == last:
            return self._hours_within(first, start, finish).total_seconds() / 3600

        midnight_after_first = datetime.combine(first + timedelta(days=1), time.min)
        midnight_before_last = datetime.combine(last, time.min)
        edges = self._hours_within(first, start, midnight_after_first) + (
            self._hours_within(last, midnight_before_last, finish)
        )
        return edges.total_seconds() / 3600 + self._whole_days(
            first + timedelta(days=1), last - timedelta(days=1)
        )

def excel_serial_to_date(serial: int | str) -> date:
    """P6 writes calendar exception dates as Excel day numbers."""
    return _EXCEL_EPOCH + timedelta(days=int(serial))


def _clock(text: str) -> time:
    """A shift time as P6 writes it: "08:00", and in some exports "8:00".

    The one-digit hour is not ISO, and `time.fromisoformat` refuses it - which
    used to drop the shift without a word. On a calendar of 8:00-12:00 and
    13:00-17:00 that left only the afternoon, so every activity on it took
    twice as long and started at 13:00, and the whole programme was wrong
    while looking entirely plausible.
    """
    hours, sep, minutes = text.strip().partition(":")
    if not sep or not hours.isdigit() or not minutes.isdigit() or len(minutes) != 2:
        raise ValueError(f"not a time of day: {text!r}")
    return time(int(hours), int(minutes))


def _shifts_from(node: Node) -> tuple[Shift, ...]:
    """Read a day's or an exception's shift children."""
    shifts: list[Shift] = []
    for child in node.children:
        start = child.attributes.get("s")
        finish = child.attributes.get("f")
        if not start or not finish:
            continue
        try:
            shift = Shift(_clock(start), _clock(finish))
        except ValueError:
            continue
        if shift.finish <= shift.start and not shift.ends_at_midnight:
            continue # runs backwards; P6 splits night shifts at 00:00
        shifts.append(shift)
    return tuple(sorted(shifts))


def build_work_calendar(
    record: CalendarRecord, base: WorkCalendar | None = None
) -> WorkCalendar:
    """Turn a parsed CALENDAR row into a calendar that can do arithmetic.

    A calendar with no work week of its own inherits its base calendar's, and
    its own exceptions are layered on top of the base's. P6 lets a project
    calendar carry nothing but exceptions, and Programme A has no base calendars at
    all, so this path is covered by synthetic fixtures only.
    """
    root = parse_clndr_data(record.clndr_data)

    weekday_shifts: dict[int, tuple[Shift, ...]] = {}
    exceptions: dict[date, tuple[Shift, ...]] = {}

    if root is not None:
        days_of_week = root.child("DaysOfWeek")
        if days_of_week is not None:
            for day_node in days_of_week.children:
                try:
                    p6_day = int(day_node.name)
                except ValueError:
                    continue
                weekday = _P6_DAY_TO_PYTHON_WEEKDAY.get(p6_day)
                if weekday is None:
                    continue
                weekday_shifts[weekday] = _shifts_from(day_node)

        exception_list = root.child("Exceptions")
        if exception_list is not None:
            for exception in exception_list.children:
                serial = exception.attributes.get("d")
                if not serial:
                    continue
                try:
                    day = excel_serial_to_date(serial)
                except ValueError:
                    continue
                # No shift children means the day is non-working; shift children
                # replace that weekday's pattern for this date only.
                exceptions[day] = _shifts_from(exception)

    if base is not None:
        if not any(weekday_shifts.values()):
            weekday_shifts = dict(base.weekday_shifts)
        exceptions = {**base.exceptions, **exceptions}

    return WorkCalendar(
        clndr_id=record.clndr_id,
        clndr_name=record.clndr_name,
        weekday_shifts=weekday_shifts,
        exceptions=exceptions,
        day_hr_cnt=record.day_hr_cnt if record.day_hr_cnt is not None else 8.0,
        week_hr_cnt=record.week_hr_cnt if record.week_hr_cnt is not None else 40.0,
        month_hr_cnt=record.month_hr_cnt if record.month_hr_cnt is not None else 172.0,
        year_hr_cnt=record.year_hr_cnt if record.year_hr_cnt is not None else 2000.0,
    )


def build_work_calendars(
    records: dict[str, CalendarRecord],
) -> dict[str, WorkCalendar]:
    """Build every calendar in a programme, resolving base calendars first.

    A base calendar cycle - which P6 does not produce but a hand-edited file
    could - is broken by treating the calendar as having no base, rather than
    recursing forever.
    """
    built: dict[str, WorkCalendar] = {}

    def build(clndr_id: str, seen: frozenset[str]) -> WorkCalendar:
        if clndr_id in built:
            return built[clndr_id]
        record = records[clndr_id]
        base: WorkCalendar | None = None
        base_id = record.base_clndr_id
        if base_id and base_id in records and base_id not in seen:
            base = build(base_id, seen | {clndr_id})
        calendar = build_work_calendar(record, base)
        built[clndr_id] = calendar
        return calendar

    for clndr_id in records:
        build(clndr_id, frozenset())
    return built
