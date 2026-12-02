"""Parsing P6's nested-bracket clndr_data."""

import pytest

from app.engine.clndr_data import ClndrDataError, parse_clndr_data

FIVE_DAY = (
    "(0||CalendarData()("
    "(0||DaysOfWeek()("
    "(0||1()())"
    "(0||2()((0||0(s|08:00|f|16:00)())))"
    "(0||3()((0||0(s|08:00|f|16:00)())))"
    "(0||7()())"
    "))"
    "(0||VIEW(ShowTotal|N)())"
    "(0||Exceptions()("
    "(0||0(d|37622)())"
    "(0||1(d|45000)((0||0(s|08:00|f|12:00)())))"
    "))"
    "))"
)


def test_parses_the_tree():
    root = parse_clndr_data(FIVE_DAY)
    assert root.name == "CalendarData"
    assert [child.name for child in root.children] == [
        "DaysOfWeek",
        "VIEW",
        "Exceptions",
    ]


def test_reads_shifts_as_attributes():
    root = parse_clndr_data(FIVE_DAY)
    monday = root.child("DaysOfWeek").child("2")
    assert monday.children[0].attributes == {"s": "08:00", "f": "16:00"}


def test_a_day_with_no_shifts_is_empty_not_missing():
    root = parse_clndr_data(FIVE_DAY)
    sunday = root.child("DaysOfWeek").child("1")
    assert sunday is not None
    assert sunday.children == []


def test_exceptions_carry_a_serial_and_optional_shifts():
    exceptions = parse_clndr_data(FIVE_DAY).child("Exceptions").children
    assert exceptions[0].attributes == {"d": "37622"}
    assert exceptions[0].children == []
    assert exceptions[1].attributes == {"d": "45000"}
    assert exceptions[1].children[0].attributes == {"s": "08:00", "f": "12:00"}


def test_single_valued_attributes():
    assert parse_clndr_data(FIVE_DAY).child("VIEW").attributes == {"ShowTotal": "N"}


@pytest.mark.parametrize(
    "separator",
    [
        "\x7f\x7f",  # what the Programme A export writes
        "\n",  # what other exports write
        "\r\n",
        "   ",
        "",
    ],
)
def test_node_separators_do_not_matter(separator):
    """Parsing runs on brackets, so whatever sits between nodes is irrelevant.

    0x7F is the one that catches people out: it is not whitespace to Python,
    and it is what the real fixture uses.
    """
    text = separator.join(
        [
            "(0||CalendarData()(",
            "  (0||DaysOfWeek()(",
            "    (0||2()(",
            "      (0||0(s|08:00|f|16:00)())))",
            "    (0||3()())))",
            "))",
        ]
    )
    root = parse_clndr_data(text)
    days = root.child("DaysOfWeek")
    assert [day.name for day in days.children] == ["2", "3"]
    assert days.child("2").children[0].attributes == {"s": "08:00", "f": "16:00"}


def test_empty_data_is_none_not_an_error():
    """A project calendar may carry nothing and inherit from its base."""
    assert parse_clndr_data("") is None
    assert parse_clndr_data("   \x7f  ") is None
    assert parse_clndr_data(None) is None


def test_several_shifts_in_one_day():
    root = parse_clndr_data(
        "(0||CalendarData()((0||DaysOfWeek()((0||2()("
        "(0||0(s|08:00|f|12:00)())(0||1(s|13:00|f|17:00)())"
        "))))))"
    )
    monday = root.child("DaysOfWeek").child("2")
    assert [shift.attributes["s"] for shift in monday.children] == ["08:00", "13:00"]


@pytest.mark.parametrize(
    "text",
    [
        "(0||CalendarData()(",  # child list never closed
        "(0||CalendarData(",  # attribute list never closed
        "(CalendarData()())",  # no || separator
    ],
)
def test_malformed_data_raises(text):
    with pytest.raises(ClndrDataError):
        parse_clndr_data(text)
