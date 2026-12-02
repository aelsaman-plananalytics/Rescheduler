"""Timestamp parsing and cell coercion."""

from datetime import datetime

import pytest

from app.parsing.dates import parse_p6_datetime
from app.parsing.fields import flag, hours, number, optional_text, text


def test_keeps_the_time_of_day():
    """The hour is what separates a start milestone from a finish milestone."""
    assert parse_p6_datetime("2026-12-01 08:00") == datetime(2026, 12, 1, 8, 0)
    assert parse_p6_datetime("2026-12-01 16:00") == datetime(2026, 12, 1, 16, 0)


def test_start_and_finish_milestones_on_one_day_are_distinguishable():
    start = parse_p6_datetime("2027-01-11 08:00")
    finish = parse_p6_datetime("2027-01-11 16:00")
    assert start != finish
    assert (finish - start).total_seconds() == 8 * 3600


def test_midnight_data_date_survives():
    assert parse_p6_datetime("2026-12-01 00:00") == datetime(2026, 12, 1, 0, 0)


@pytest.mark.parametrize("value", [None, "", "   "])
def test_absent_values_are_none(value):
    assert parse_p6_datetime(value) is None


@pytest.mark.parametrize(
    "value",
    [
        "2026-12-01 99:99",  # hour and minute out of range
        "2026-02-30 08:00",  # calendar impossibility
        "2026-13-01 08:00",  # month out of range
        "not a date",
        "2026-12-01",  # date with no time is not P6's shape
    ],
)
def test_malformed_values_are_none_rather_than_raising(value):
    """One bad cell must not fail an entire import."""
    assert parse_p6_datetime(value) is None


def test_non_ascii_digits_do_not_raise():
    """\\d is Unicode-aware by default; int() then rejects what it matched."""
    assert parse_p6_datetime("٢٠٢٦-١٢-٠١ ٠٨:٠٠") is None


def test_surrounding_whitespace_is_tolerated():
    assert parse_p6_datetime("  2026-12-01 08:00  ") == datetime(2026, 12, 1, 8, 0)


def test_blank_and_zero_are_different_numbers():
    """A complete activity has no total float; a critical one has zero."""
    assert number({"total_float_hr_cnt": ""}, "total_float_hr_cnt") is None
    assert number({"total_float_hr_cnt": "0"}, "total_float_hr_cnt") == 0.0


def test_hours_are_kept_in_hours():
    assert hours({"target_drtn_hr_cnt": "232"}, "target_drtn_hr_cnt") == 232.0


def test_missing_key_is_none():
    assert number({}, "free_float_hr_cnt") is None


def test_unparseable_number_is_none():
    assert number({"lag_hr_cnt": "eight"}, "lag_hr_cnt") is None


def test_negative_numbers_are_kept():
    """Negative float is a real P6 output and must never be clamped."""
    assert number({"total_float_hr_cnt": "-40"}, "total_float_hr_cnt") == -40.0


@pytest.mark.parametrize(
    "raw,expected", [("Y", True), ("y", True), ("N", False), ("", False), ("X", False)]
)
def test_flags(raw, expected):
    assert flag({"sched_retained_logic": raw}, "sched_retained_logic") is expected


def test_text_strips_and_optional_text_nulls_blanks():
    assert text({"task_code": "  A-100 "}, "task_code") == "A-100"
    assert optional_text({"cstr_type": "   "}, "cstr_type") is None
    assert optional_text({"cstr_type": "CS_MSOA"}, "cstr_type") == "CS_MSOA"
